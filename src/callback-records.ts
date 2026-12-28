// Read the externally supplied record signatures. A function pointer is
// data, not a function body: parameter names are optional and its result
// can use associated types of the record's generic parameter.
import {implementationItems} from "./associated-impl-syntax";
import {bind,inside,print,type Captures} from "./choice-head";
import {binding} from "./flow-bindings";
import {parametersAt,parts,type Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {same} from "./query-contract";
import {formals,types} from "./receiver-types";
import {indent} from "./record-code";
import {memberName,recordFields,typeName,variants} from "./record-fields";
import type {RecordBinding,RecordIndex} from "./record-index";
import {groupEnd} from "./rust";
import {latchProtocol} from "./thread-stores";
import {fingerprintType} from "./verify-inputs";
import {need} from "./traversal-model";
import type {Use} from "./use";

type Inputs=Map<string,number>;
export function externalParams(b:RecordBinding){
  const {owner,name,kind}=b;
  if(b.hashMap||b.external==="rustc_hash::FxHashMap")return 2;
  if(b.external==="core::sync::atomic::AtomicU64")return 0;
  need(owner.local&&["type","enum","struct"].includes(kind),"expected input type "+name);
  if(b.indexType&&b.indexMax)return 0;
  if(owner.source().items.has(name))return formals(b).params.length;
  // Macro-produced declarations don't have ordinary formal lists.
  if(kind==="enum"&&name==="DepKind"){
    signature(owner,"crate::queries::rustc_with_all_queries!{define_dep_nodes!}");
    signature(owner,"#[repr(u16)]pub enum DepKind{");
    return 0;
  }
  signature(owner,"rustc_with_all_queries!{define_query_api!}");
  const api=owner.parent?.()?.child("query")?.child("query_api");
  const arity=Number(!["Providers","ExternProviders"].includes(name));
  signature(api,"pub "+kind+" "+name+(arity?"<'tcx>":"")+"{");
  return arity;
}

function inputs(ctx:RecordIndex,a:Captures,uses:Use[]){
  const {scope}=ctx,cache=binding(scope,a.cache[0],"trait"),key=binding(scope,a.keyTrait[0],"trait");
  same(cache.owner,key.name,key);
  signature(cache.owner,print(a,"pub trait @cache:Sized{type @keyType:@keyTrait;type @valueType:Copy;"));
  signature(key.owner,print(a,"fn @local(&self)->Option<Self::LocalQueryKey>{None}"));
  need(key.owner.prelude("Option")&&key.owner.prelude("None")&&
    ["Option","String","Debug"].every(n=>scope.prelude(n))&&["str","u8","bool"].every(n=>scope.primitive(n)),
    "record prelude");
  let ts=`import type { Option } from "@rc2ts/compat";
export { fmt, type Option, type str, type bool, type u8 } from "@rc2ts/compat";
export type String = string;
declare const record: unique symbol;
`+print(a,`export interface @keyTrait { @local(): ReturnType<typeof Option<unknown>>; }
export interface @cache { readonly @keyType: @keyTrait; readonly @valueType: unknown; }
`);
  const arities:Inputs=new Map([["Option",1],["str",0],["u8",0],["bool",0],["String",0],[a.mode[0],0]]);
  const names=new Set<string>();
  for(const u of uses){
    const name=typeName(u.local),b=scope.find([name]);
    need(!names.has(name)&&!u.glob&&b&&b.name===name,"record import "+name);
    names.add(name);
    same(scope,u.path.join("::"),b);
    if(name==="fmt"){need(b.external==="alloc::fmt","fmt");continue;}
    if(name===key.name||name===cache.name)continue;
    const count=externalParams(b),vars=Array.from({length:count},(_,i)=>"T"+i);
    arities.set(name,count);
    const hash=fingerprintType(b);
    if(hash){ts+=hash;continue;}
    if(b.owner.local&&b.kind==="struct"&&b.owner.source().tokens.includes("Condvar")){
      const group=latchProtocol(b.owner.source().tokens);
      if(group&&[group.cycle[0],group.state[0]].includes(name)){
        ts+="export type { "+name+" } from "+JSON.stringify(ctx.link(b.owner))+";\n";
        continue;
      }
    }
    // Private, nominal TS inputs. No field operations or construction
    // are assumed for types which only travel through function pointers.
    const id=JSON.stringify(b.external??b.owner.id+"::"+name);
    const target=b.indexType?'import("@rc2ts/collections").Index<"'+name+'">':
      "{ readonly [record]: readonly ["+[id,...vars].join(", ")+"] }";
    ts+="export type "+name+types(vars)+" = "+target+";\n";
  }
  need(["fmt",key.name,cache.name].every(n=>names.has(n)),"missing callback bounds");
  ctx.provide(scope,"imports",ts);
  return {arities,names:[...names,"str","bool","Option","String","u8"]};
}

export function fieldType(a:Captures,arities:Inputs,cache:boolean){
  function parse(row:Row):string{
    const [head,mid,end]=row;
    if(head==="("){
      const body=inside(row,"("),tuple=parts(body);
      need(tuple.length>1,"tuple fields");
      return "["+tuple.map(parse).join(", ")+"]";
    }
    if(head==="&"){
      const i=mid==="'"?3:1;
      if(i===3)need(end==="static"||end===a.lt[0],"unbound reference lifetime");
      const inner=row.slice(i+Number(row[i]==="mut"));
      if(inner[0]==="[")return "readonly "+parse(inside(inner,"["))+"[]";
      return parse(inner);
    }
    if(head==="'"){
      need(row.length===2&&(mid===a.lt[0]||mid==="_"),"unknown region");
      return mid==="_"?"unknown":typeName(mid);
    }
    if(head==="fn"){
      const at=groupEnd(row,1);
      need(mid==="("&&row[at]==="->","typed function pointer");
      const used=new Set<string>(),params=parts(row.slice(2,at-1)).map((p,i)=>{
        const named=p[1]===":",n=named?typeName(p[0]):"arg"+i;
        need(!used.has(n),"duplicate callback argument");used.add(n);
        return n+": "+parse(p.slice(named?2:0));
      });
      return "("+params.join(", ")+") => "+parse(row.slice(at+1));
    }
    if(cache&&head===a.c[0]){
      if(row.length===1)return typeName(head);
      need(row.length===3&&mid==="::"&&[a.keyType[0],a.valueType[0]].includes(end),"unknown associated type");
      return typeName(head)+"["+JSON.stringify(end)+"]";
    }
    const args=parametersAt(row,1);
    need(args.end===row.length&&arities.get(head)===args.params.length,"invalid input type "+row.join(" "));
    return typeName(head)+types(args.params.map(parse));
  }
  return parse;
}

export function callbackRecords(tokens:Row,get:()=>RecordIndex){
  if(!["enum","impl","write_str","is_some","fmt","Debug","&&","||","fn"].every(k=>tokens.includes(k)))return;
  const plan=implementationItems(tokens,["struct","impl","enum"]);
  if(!plan)return;
  const a=bind(plan.items.flatMap(e=>e.d.row),`
    #[derive(Debug)]pub enum @mode @@choices
    pub struct @table<'@lt,@c:@cache> @@fields
    impl<'@lt,@c:@cache> @table<'@lt,@c>{
      pub fn @check(&self,@key:@c::@keyType)->bool{
        self.@flag&&(!self.@other||@key.@local().is_some())
      }
    }
    impl<'@lt,@c:@cache>fmt::Debug for @table<'@lt,@c>{
      fn fmt(&self,@out:&mut fmt::Formatter<'_>)->fmt::Result{
        @out.write_str(self.@name)
      }
    }
    pub struct @system<'@lt> @@rest`);
  if(!a)return;
  const ctx=get(),cache=binding(ctx.scope,a.cache[0],"trait");
  const decl=cache.owner.source().items.get(cache.name);
  const traits=decl&&bind(decl.row.slice(decl.start,decl.row.indexOf("{")+11),
    "trait @cache:Sized{type @keyType:@keyTrait;type @valueType:Copy;",a);
  need(traits,"cache associated types");
  const {arities,names}=inputs(ctx,traits,plan.groups.flat());
  const unique=[a.mode[0],a.table[0],a.system[0],a.lt[0],a.c[0],...names];
  unique.forEach(typeName);
  need(new Set(unique).size===unique.length&&a.key[0]!=="self","ambiguous callback identifiers");
  const {items,notes}=plan;
  const ts=[...notes(1),"import { "+names.join(", ")+" } from "+JSON.stringify(ctx.relative(ctx.scope,"imports"))+";",""];
  const start=(i:number,head:string)=>{
    const e=items[i];
    ts.push(...notes(e.at+1),print(a,head)+" {");
    return e.at+e.d.row.indexOf("{")+1;
  }
  let pos=start(0,"export enum @mode");
  const tags=variants(inside(a.choices));
  for(const part of parts(inside(a.choices))){
    need(part.length===1&&tags.has(part[0]),"unit callback mode");
    ts.push(indent([...notes(pos+1),memberName(part[0])+","].join("\n")));
    pos+=part.length+1;
  }
  ts.push("}","");
  const fields=(i:number,head:string,group:Row)=>{
    let pos=start(i,head),callbacks=0;
    const body=inside(group),fields=recordFields(body),parse=fieldType(traits,arities,i===1);
    for(const part of parts(body)){
      const f=fields.get(part[1]);
      need(f&&part[0]==="pub"&&!f.initial&&part.length===3+f.type.length,"public record field");
      if(f.type.includes("fn"))callbacks++;
      ts.push(indent([...notes(pos+1),f.name+": "+parse(f.type)+","].join("\n")));
      pos+=part.length+1;
    }
    ts.push("}","");
    if(i===1)need(callbacks,"function pointer fields");
    return fields;
  }
  const table=fields(1,"export interface @table<@lt, @c extends @cache>",a.fields);
  for(const flag of [a.flag,a.other])need(table.get(flag[0])?.type.join(" ")==="bool","predicate flag");
  need(table.get(a.name[0])?.type.join(" ")==="& ' static str"&&
    ![a.check[0],"fmt","constructor"].some(k=>table.has(k))&&a.check[0]!=="fmt"&&a.check[0]!=="constructor","debug record");
  pos=start(2,"export class @table<@lt, @c extends @cache>");
  ts.push(...notes(pos+1).map(indent),print(a,`    @check(@key: @c["@keyType"]): bool {
        const self = this;
        return self.@flag && (!self.@other || @key.@local().is_some());
    }
`),...notes(items[4].at).map(indent),print(a,`    fmt(@out: fmt.Formatter): fmt.Result {
        return @out.write_str(this.@name);
    }
}`),"");
  fields(4,"export interface @system<@lt>",a.rest);
  return ts.join("\n")+notes(Infinity).map(t=>t+"\n").join("");
}
