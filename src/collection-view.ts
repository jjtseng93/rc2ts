// Read-only methods over keyed collections. Lookups retain the Rust
// Option/iterator chain so the checked argument is evaluated exactly once.
import {implementationItems} from "./associated-impl-syntax";
import {ensure} from "./body-inputs";
import {BodyReader,type Expr} from "./body-syntax";
import {indexAlias} from "./index-alias";
import {sameBinding} from "./input-shapes";
import {attributeComment,metadataAttribute} from "./item-attributes";
import {parametersAt,parts,type Row} from "./item-syntax";
import {members,method,type Method} from "./receiver-types";
import {indent} from "./record-code";
import {structure,typeName} from "./record-fields";
import type {RecordBinding,RecordIndex} from "./record-index";
import {shape} from "./record-repetitions";
import type {ResolveUse} from "./use";

type Value={kind:"map"|"set"|"vector"|"copy"|"record"|"key"|"bool"|"lookup"|"iter"|"flat"|"output";name:string;item?:Value;key?:string;ref?:boolean};
type Term={v:Value;ts:string};
function body(fn:Method,fields:Map<string,Value>,type:(row:Row)=>Value){
  const params=new Map<string,Value>();
  const args=fn.params.map(p=>{
    ensure(!params.has(p.name)&&p.name!=="self","duplicate parameter");
    const v=type(p.type);params.set(typeName(p.name),v);
    return p.name+": "+v.name;
  });
  const result=type(fn.result);
  const read=(e:Expr):Term=>{
    if(e.kind==="group")return read(e.inner);
    if(e.kind==="path"){
      const name=e.path.segments[0],v=params.get(name);
      ensure(e.path.segments.length===1&&!e.path.qualifier&&!e.path.args.some(a=>a.length)&&v,"unbound parameter");
      return {v,ts:name};
    }
    if(e.kind==="field"){
      const v=fields.get(e.key);
      ensure(v&&!e.types.length&&e.base.kind==="path"&&!e.base.path.qualifier&&!e.base.path.args.some(a=>a.length)&&
        e.base.path.segments.join("::")==="self","unknown field");
      return {v,ts:"this."+e.key};
    }
    if(e.kind==="unary"){
      const {v,ts}=read(e.value);
      if(e.op==="&"&&!v.ref&&v.kind==="key")return {v:{...v,ref:true},ts};
      if(e.op==="*"&&v.ref&&(v.kind==="key"||v.kind==="copy"))return {v:{...v,ref:false},ts};
      throw SyntaxError("wrong borrow");
    }
    ensure(e.kind==="call"&&e.callee.kind==="field"&&!e.callee.types.length,"unsupported collection operation");
    const {v,ts:base}=read(e.callee.base),key=e.callee.key,p=e.args.map(read);
    const ts=base+"."+key+"("+p.map(a=>a.ts).join(", ")+")";
    if(v.kind==="map"||v.kind==="set"){
      ensure(p.length===1&&p[0].v.ref&&p[0].v.name===v.key,"wrong index type");
      if(key==="contains"&&v.kind==="set")return {v:{name:"bool",kind:"bool"},ts};
      if(key==="get"&&v.kind==="map")return {v:{name:"Option",kind:"lookup",item:v.item},ts};
    }
    ensure(!p.length&&v.item,"wrong collection receiver");
    if(v.kind==="lookup"){
      if(key==="unwrap")return {v:{...v.item,ref:true},ts};
      if(key==="into_iter")return {v:{...v,kind:"iter"},ts};
    }
    if(v.kind==="iter"&&key==="flatten"&&v.item.kind==="vector")return {v:{...v,kind:"flat",item:v.item.item},ts};
    if(v.kind==="flat"&&key==="copied"&&v.item.kind==="key")return {v:{name:"Iterator<"+v.item.name+">",kind:"output"},ts};
    throw SyntaxError("unsupported iterator method "+key);
  };
  const statements=new BodyReader(fn.body!).read(),[s]=statements;
  ensure(statements.length===1&&s.kind==="expr"&&!s.semi&&!s.attrs.length,"expected tail expression");
  const {v,ts}=read(s.value);
  ensure(v.name===result.name&&v.kind===result.kind&&!v.ref&&!result.ref&&["bool","copy","output"].includes(v.kind),
    "invalid return type");
  return typeName(fn.name)+"("+args.join(", ")+"): "+result.name+" {\n    return "+ts+";\n}";
}

function renderIndexView(tokens:Row,ctx:RecordIndex,resolve:ResolveUse){
  const plan=implementationItems(tokens,["struct","impl"]);
  if(!plan)return;
  const {items,groups,notes}=plan,{scope}=ctx;
  ensure(scope.prelude("Vec")&&scope.prelude("Iterator")&&scope.primitive("bool"),"shadowed prelude");
  const imports=new Map<string,RecordBinding>(),names:Row=[],lines:Row=[],derived=new Set<string>(),used=new Set<string>();
  const defined=new Map<string,Value>(),aliases=new Map<string,ReturnType<typeof indexAlias>>();
  for(const u of groups.flat()){
    const b=scope.find(u.path),name=typeName(u.local);
    ensure(!u.glob&&!u.selfImport&&b&&b.owner.local&&sameBinding(scope.find([name]),b)&&
      !imports.has(name)&&!["Vec","bool","Iterator","Self","Debug","Copy","Clone","Hash","Eq","PartialEq"].includes(name),"unknown or conflicting import");
    imports.set(name,b);names.push(name);
    if(b.kind==="macro"){
      ensure(resolve.isDerive?.(name,[]),"non-derive macro");
      const dep=resolve.deriveType?.(u);
      ensure(dep&&dep.name===b.name&&!dep.attribute,"invalid derive dependency");
      lines.push("export type { "+b.name+(name===b.name?"":" as "+name)+" } from "+JSON.stringify(dep.spec)+";");
      derived.add(name);
    }else if(b.kind==="type")aliases.set(name,indexAlias(b));
    else ensure(b.kind==="struct","unsupported imported type");
  }
  ensure(aliases.size,"missing index alias");
  for(const [name,info] of aliases){
    const key=[...imports].find(([,b])=>sameBinding(b,info.key))?.[0];
    ensure(key,"missing key import");
    if(!defined.has(key)){
      defined.set(key,{kind:"key",name:key});
      lines.push("export type "+key+" = { readonly "+info.field+": number };");
    }
    const kind=info.map?"map":"set";
    defined.set(name,{kind,name,key});
    lines.push("export type "+name+(info.map?"<V>":"")+" = "+
      (info.map?"V extends readonly "+key+"[] ? import(\"@rc2ts/collections\").IndexListMap<"+key+"> : ":"")+"import(\"@rc2ts/collections\")."+
      (info.map?"IndexMap<"+key+", V>":"IndexSet<"+key+">")+";");
  }
  for(const u of groups.flat()){
    const name=u.local,b=imports.get(name)!;
    if(b.kind!=="struct"||defined.has(name))continue;
    const d=b.owner.source().items.get(b.name);
    ensure(d?.attrs.some(a=>a[0]==="derive"&&a.includes("Copy")),"non-Copy data");
    const spec=ctx.typeImport(scope,u.path,true);
    lines.push("export type { "+b.name+(name===b.name?"":" as "+name)+" } from "+JSON.stringify(spec)+";");
    defined.set(name,{name,kind:"copy"});
  }
  const type=(row:Row):Value=>{
    const m:Record<string,string>={};
    if(shape(row,"impl Iterator < Item = @item >",m)){
      const item=type([m.item]);
      ensure(item.kind==="key","unsupported output item");
      return {kind:"output",name:"Iterator<"+item.name+">"};
    }
    if(row[0]==="&"){
      const t=type(row.slice(1));
      ensure(t.kind==="key"&&!t.ref,"invalid key reference");
      return {...t,ref:true};
    }
    const name=row[0],args=parametersAt(row,1);
    ensure(args.end===row.length,"trailing type");
    if(name==="bool"&&row.length===1)return {name,kind:"bool"};
    const t=defined.get(name);
    if(name==="Vec"||t?.kind==="map"){
      ensure(args.params.length===1,"expected one argument");
      const item=type(args.params[0]);
      ensure(!item.ref&&(name==="Vec"?item.kind==="key":["copy","vector"].includes(item.kind)),"invalid container item");
      if(item.kind==="vector")ensure(t?.key===item.item?.name,"foreign index vector");
      used.add(name);
      return {kind:name==="Vec"?"vector":"map",name:name+"<"+item.name+">",key:t?.key,item};
    }
    ensure(t&&row.length===1,"unresolved type "+name);used.add(name);return t;
  };
  const records=new Map<string,{lines:Row;fields:Map<string,Value>;keys:Set<string>}>();
  const header=notes(items[0].at);
  for(const {kind,d,at} of items){
    const name=typeName(d.row[d.start+1]);
    ensure(!["Vec","bool","Iterator","Self"].includes(name),"conflicting record name");
    if(kind==="struct"){
      const list=structure(d),b=scope.find([name]);
      ensure(list?.size&&d.vis==="pub"&&!defined.has(name)&&!imports.has(name)&&b?.owner===scope&&b.kind==="struct",
        "expected a local public record");
      const lines=notes(at+d.start+1);
      for(const a of d.attrs){
        if(!metadataAttribute(a)){
          ensure(a[0]==="derive"&&a[1]==="("&&a.at(-1)===")","unsupported record attribute");
          for(const p of parts(a.slice(2,-1))){
            ensure(p.length===1&&(derived.has(p[0])||["Debug","Clone","Copy","Eq","PartialEq","Hash"].includes(p[0])&&
              scope.prelude(p[0])),"unresolved derive");
            used.add(p[0]);
          }
        }
        lines.push(attributeComment(["#","[",...a,"]"]));
      }
      const fields=new Map<string,Value>();
      lines.push("export class "+name+" {");
      let pos=d.start+3;
      for(const f of list.values()){
        pos=d.row.indexOf(f.name,pos);
        ensure(pos>=0&&f.vis==="pub"&&!f.initial&&f.name!=="constructor","invalid record field");
        const v=type(f.type);ensure(!v.ref&&v.kind!=="output","invalid storage");
        fields.set(f.name,v);lines.push(...notes(at+pos+1).map(indent),"    declare "+f.name+": "+v.name+";");
        pos+=2+f.type.length;
      }
      lines.push(...notes(at+d.row.length).map(indent));
      records.set(name,{fields,lines,keys:new Set(fields.keys())});defined.set(name,{name,kind:"record"});
    }else{
      const record=records.get(name);
      ensure(record&&!d.vis&&d.start===0&&d.row[2]==="{"&&records.get([...records.keys()].at(-1)!)===record,"expected adjacent inherent block");
      let pos=3;
      for(const f of members(d.row,2)){
        const fn=method(f);
        ensure(fn?.body&&fn.receiver==="shared"&&f.vis==="pub"&&f.row[f.start]==="fn"&&
          f.attrs.every(a=>metadataAttribute(a))&&!fn.generics.length&&!fn.predicates.length&&
          fn.name!=="constructor"&&!record.keys.has(fn.name),"invalid collection member");
        pos+=f.row.length;
        record.keys.add(fn.name);
        record.lines.push("",...notes(at+pos).map(indent),indent(body(fn,record.fields,type)));
      }
    }
  }
  ensure(names.every(n=>used.has(n)),"unused dependency");
  lines.push("export type Vec<T> = readonly T[];","export type bool = boolean;","export interface Iterator<T> { next(): T | null; }");
  const spec=ctx.inputs(scope,lines.join("\n")+"\n");
  const out=[...header,"import type { "+[...names,"Vec","bool","Iterator"].join(", ")+" } from "+JSON.stringify(spec)+";"];
  for(const r of records.values())out.push("",...r.lines,"}");
  return [...out,...notes(Infinity),""].join("\n");
}

export function collectionView(tokens:Row,resolve:ResolveUse){
  if(!tokens.includes("struct")||!tokens.includes("impl")||!tokens.includes("fn")||
     !tokens.includes("get")&&!tokens.includes("contains")||!resolve.recordIndex)return;
  try{return renderIndexView(tokens,resolve.recordIndex(),resolve);}
  catch(e){if(!(e instanceof SyntaxError))throw e;}
}
