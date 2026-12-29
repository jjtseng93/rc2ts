// Boolean inherent methods over an enum may use a local glob or qualified
// patterns. Consume every pattern, including tuple wildcard arity, in order.
import {variantFunctions,type Family} from "./debug-variants";
import {implementationItems,type Entry} from "./associated-impl-syntax";
import {sameBinding} from "./input-shapes";
import {attributeComment} from "./item-attributes";
import {parametersAt,parts,type Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {arms,pattern} from "./query-patterns";
import {decl,formals,types} from "./receiver-types";
import {typeName,variants,type Variant} from "./record-fields";
import {attributes,type RecordBinding,type RecordIndex} from "./record-index";
import {shape} from "./record-repetitions";
import {need} from "./traversal-model";
import type {ResolveUse,Use} from "./use";

function tests(c:MethodSyntax,{name,param}:Family,values:Map<string,Variant>){
  c.need("{");
  const functions=new Set<string>(),out:Row=[];
  while(c.peek()!=="}"){
    c.need("pub","fn");
    const f=typeName(c.take());
    need(!functions.has(f),"unique variant predicates");functions.add(f);
    c.need("(","self",")","->","bool","{");
    const glob=c.accept("use","self","::",name,"::","*",";");
    c.need("match","self");
    const rows=arms(c.group("{")),left=new Set(values.keys());
    out.push("export function "+f+"<"+param+" extends Interner>(self: "+name+"<"+param+">): bool {","    switch (self.tag) {");
    for(const {patterns,body} of rows){
      need(body.length===1&&["true","false"].includes(body[0])&&left.size,"reachable boolean arm");
      for(const row of patterns){
        if(row.length===1&&row[0]==="_"){
          need(patterns.length===1,"wildcard arm");
          out.push("        default:");left.clear();
        }else{
          const v=pattern(glob?[name,"::",...row]:row,{path:name,variants:values});
          need(!v.names.length&&left.delete(v.name),"non-binding variant test");
          out.push('        case "'+v.name+'":');
        }
      }
      out.push("            return "+body[0]+";");
    }
    need(!left.size,"exhaustive boolean match");
    out.push("    }","}","");
    c.need("}");
  }
  c.need("}");c.done();
  need(functions.size,"predicate methods");
  return out;
}

function pair(items:Entry[]){
  const [first,second]=items;
  const {row,start}=first.d;
  need(first.d.vis==="pub"&&second.d.start===0,"public comparison record");
  const n=shape(row.slice(start),"struct @name<@t>{pub @a:@t,pub @b:@t,}");
  need(n&&shape(second.d.row,"impl<@t>@name<@t>{pub fn new(@a:@t,@b:@t)->Self{@name{@a,@b}}}",n),
    "matching two-field record constructor");
  const {t,name,a,b}=n;
  need(a!==b&&[t,name,a,b].every(k=>typeName(k)===k&&k!=="constructor"),"pair names");
  return {name,a,b,fields:["export class "+name+"<"+t+"> {",
    "    constructor(public "+a+": "+t+", public "+b+": "+t+") {}"],
    method:["    static new<"+t+">("+a+": "+t+", "+b+": "+t+"): "+name+"<"+t+"> {",
      "        return new "+name+"("+a+", "+b+");","    }","}",""]};
}

// A private tuple field cannot be manufactured by a consumer. Only the
// upstream public unit constructor is available for the first case.
function unitConversion(ctx:RecordIndex,items:Entry[],family:Family){
  const {name,param}=family,type=name+"<"+param+">",actual=ctx.scope,head="impl<"+param+":Interner>From<"+type+">for ";
  const a=shape(items[0].d.row,head+"@unit{fn from(_:"+type+")->@unit{@unit}}");
  need(a&&shape(items[1].d.row,head+"@wrapper{fn from(_:"+type+")->@wrapper{@wrapper::@case(@unit)}}",a),"unit From projections");
  const {unit,wrapper}=a,tag=a.case;
  const value=actual.find([unit]),choice=actual.find([wrapper]);
  need(value?.kind==="struct"&&choice?.kind==="enum"&&value.owner===choice.owner&&value.owner.local,"wrapper source");
  const spec=unitWrapper(ctx,value,choice,tag);
  const methods=[unit,wrapper].map((target,i)=>[
    "export class From"+name+"For"+target+" {",
    "    static from<"+param+" extends Interner>(_: "+type+"): "+target+" {",
    "        return "+(i?wrapper+"."+tag+"("+unit+")":unit)+";","    }","}",""]);
  return {unit,wrapper,spec,methods};
}

export function unitWrapper(ctx:RecordIndex,value:RecordBinding,choice:RecordBinding,tag:string){
  const unit=value.name,wrapper=choice.name;
  need(value.kind==="struct"&&choice.kind==="enum"&&value.owner===choice.owner&&value.owner.local,"unit pair");
  const owner=value.owner,d=decl(value),v=decl(choice);
  need(d.vis==="pub"&&v.vis==="pub"&&shape(d.row.slice(d.start),"struct "+unit+";")&&v.row[v.start+2]==="{","unit and enum");
  const options=variants(v.row.slice(v.start+3,-1)),payload=options.get(tag)?.tuple;
  need(options.size===2&&payload?.length===1&&shape(payload[0],unit),"unit option");
  options.delete(tag);
  const [other]=options.values(),second=other.tuple?.[0];
  need(other.tuple?.length===1&&second?.length===1,"second tuple option");
  const x=owner.find(second);
  need(x?.kind==="struct"&&x.owner===owner&&decl(x).vis==="pub"&&
    shape(decl(x).row.slice(decl(x).start),"struct "+x.name+"(());"),"private unit argument");
  const code=[
    // A distinct class keeps the unit constructor separate from unrelated
    // one-field discriminants in consumers with many tagged inputs.
    "class Unit { readonly tag = "+JSON.stringify(unit)+" }",
    "export const "+unit+" = new Unit();",
    "export type "+unit+" = typeof "+unit+";",
    "declare const privateField: unique symbol;",
    "export type "+x.name+" = { readonly [privateField]: void };",
    "export type "+wrapper+" =",
    "    | { readonly tag: "+JSON.stringify(tag)+"; readonly data: "+unit+" }",
    "    | { readonly tag: "+JSON.stringify(other.name)+"; readonly data: "+x.name+" };",
    "export const "+wrapper+" = {",
    ...[[tag,unit],[other.name,x.name]].map(([key,arg])=>"    "+key+"(data: "+arg+"): "+wrapper+
      " { return { tag: "+JSON.stringify(key)+", data }; },"),
    "};",""
  ];
  return ctx.provide(owner,unit,code.join("\n"));
}

function inputs(ctx:RecordIndex,resolve:Pick<ResolveUse,"recordIndex"|"deriveType"|"isDerive">,groups:Use[][],local:string,param:string,unit:string,wrapper:string,spec:string){
  const {scope}=ctx,used=new Set<string>(),sources=new Map<string,RecordBinding>();
  const signatures=new Set<string>(),typesByName=new Map<string,string>(),slots=new Set<string>(),scalars=new Set(["bool"]);
  const root:Row=[],imports:Row=[],macro=new Set<string>();
  let namespace="";
  const use=(name:string)=>{
    const b=sources.get(name);
    need(b,"input "+name);
    used.add(name);
    return b;
  };
  for(const group of groups){
    const names:Row=[];
    let path="",runtime=false;
    for(const u of group){
      const name=typeName(u.local),b=scope.find([name]);
      need(!u.glob&&b&&!sources.has(name)&&!["variant","source","Eq","Variant","Option","bool","usize","u8"].includes(name),"unique type dependency "+name);
      sources.set(name,b);
      if(u.selfImport){
        need(!namespace&&shape(u.path,"crate")&&b.kind==="mod"&&b.owner===scope.parent?.(),"crate alias");
        namespace=name;
        continue;
      }
      need(sameBinding(scope.find(u.path),b)&&u.path.at(-1)===name,"use "+name);
      let target:string;
      if(b.kind==="macro"){
        const dep=resolve.deriveType?.(u);
        need(dep&&dep.name===b.name&&dep.attribute===(name==="derive_where")&&
          (dep.attribute?b.owner.id==="derive_where":b.owner.id==="rustc_type_ir_macros"&&
            ["GenericTypeVisitable","TypeFoldable_Generic","TypeVisitable_Generic"].includes(name)),"derive import");
        macro.add(name);target=dep.spec;
      }else if(name===unit||name===wrapper){
        target=spec;runtime=true;used.add(name);
      }else if(u.path[0]==="crate"){
        root.push(name);continue;
      }else{
        need(b.kind==="enum"&&b.owner.local&&decl(b).vis==="pub"&&formals(b).params.length===0,"external enum");
        target=ctx.typeImport(scope,u.path,true);
      }
      need(!path||target===path,"named import group");
      path=target;names.push(name);
    }
    if(names.length){
      const line=(runtime?"import ":"import type ")+"{ "+names.join(", ")+" } from "+JSON.stringify(path)+";";
      imports.push(line);
      if(!runtime&&!macro.has(names[0]))signatures.add(line);
    }
  }
  const interner=use("Interner");
  need(interner.kind==="trait"&&interner.owner.local&&namespace&&["Eq","From"].every(k=>scope.prelude(k)),"enum parameter");
  function attrs(e:Entry,record:boolean){
    const active=new Set<string>(),result:Row=[];
    for(const a of e.d.attrs){
      if(shape(a,"lint::pass_by_value")||shape(a,"rustc_pass_by_value"))continue;
      if(a[0]==="derive_where"){
        need(!record&&macro.has(a[0])&&shape(a,"derive_where(Clone,Copy,PartialEq,Debug;"+param+":Interner)"),"record derive");
        used.add(a[0]);active.add(a[0]);
      }else{
        need(a[0]==="derive"&&a[1]==="("&&a.at(-1)===")","derived type");
        for(const t of parts(a.slice(2,-1))){
          const key=t[0];
          need(t.length===1&&!active.has(key),"derive name");
          if(macro.has(key)){
            need(resolve.isDerive?.(key,[]),"macro derive");used.add(key);
          }else need(record&&["Clone","Copy","Debug","PartialEq","Eq"].includes(key)&&scope.prelude(key),"standard derive "+key);
          active.add(key);
        }
      }
      result.push(attributeComment(["#","[",...a,"]"]));
    }
    need(record?active.has("PartialEq")&&active.has("Eq"):active.has("derive_where"),"equality marker");
    return {result,active};
  }
  function render(row:Row,active:Set<string>){
    const meta=attributes(row);
    need(!meta.attrs.length||meta.attrs.length===1&&shape(meta.attrs[0],"type_visitable(ignore)")&&
      [...active].some(n=>macro.has(n)&&resolve.isDerive?.(n,[],"type_visitable")),"payload attributes");
    function parse(r:Row,pair=true):string{
      const qualified=r[1]==="::",name=typeName(r[qualified?2:0]);
      const {end,params}=parametersAt(r,qualified?3:1);
      need(end===r.length,"complete payload");
      if(qualified&&r[0]===param){
        const signature=decl(interner).row;
        need(!params.length&&signature.some((t,i)=>t==="type"&&signature[i+1]===name&&signature[i+2]===":"),"associated type "+name);
        slots.add(name);return param+'["'+name+'"]';
      }
      if(!qualified&&name===local){
        need(pair&&params.length===1,"pair type");return name+types([parse(params[0],false)]);
      }
      if(!qualified&&name==="Option"){
        need(params.length===1&&scope.prelude(name)&&params[0].length===1&&["usize","u8","bool"].includes(params[0][0]),"standard scalar option");
        scalars.add(name);return name+types([parse(params[0],false)]);
      }
      if(!qualified&&["bool","u8","usize"].includes(name)){
        need(!params.length&&scope.primitive(name),"scalar");scalars.add(name);return name;
      }
      const path=qualified?[r[0],name]:[name];
      if(qualified)need(r[0]===namespace&&use(namespace).kind==="mod","nested type");
      const b=qualified?scope.find(path):use(name);
      need(b&&b.owner.local&&b.name===name&&["enum","struct"].includes(b.kind)&&decl(b).vis==="pub","extern type "+name);
      const formal=formals(b).params;
      need(formal.length===params.length&&params.length<=1,"exact arity");
      if(params.length)need(shape(params[0],param)&&formal[0][1]===":"&&sameBinding(b.owner.find([formal[0][2]]),interner),"interner binding");
      if(qualified||root.includes(name)){
        need(sameBinding(scope.find(["crate",name]),b),"verified crate reexport");
        const args=params.length?"<I>":"";
        typesByName.set(path.join("."),"type "+name+args+" = import("+JSON.stringify(ctx.typeImport(scope,["crate",name],true))+")."+name+args+";");
      }
      return path.join(".")+types(params.length?[param]:[]);
    }
    return parse(row.slice(meta.end));
  }
  function finish(){
    need(sources.size===used.size&&slots.size,"all inputs consumed");
    need(root.every(n=>n==="Interner"||typesByName.has(n)),"crate helper inputs");
    const std=[...scalars].join(", ");
    const host=[...scalars].map(k=>k==="usize"||k==="u8"?k:"type "+k).join(", ");
    const helper=[
      'import { variant, '+host+' } from "@rc2ts/host";',...signatures,
      'import type * as source from "'+ctx.relative(scope)+'";',
      'export type Eq<T> = { readonly trait: "core::cmp::Eq"; readonly Self: T };',
      'export interface Interner {',...[...slots].map(k=>"    readonly "+k+": unknown;"),"}",
      ...root.filter(n=>n!=="Interner").map(n=>"export "+typesByName.get(n)),
      "export declare namespace "+namespace+" {",
      ...[...typesByName].filter(([n])=>n.startsWith(namespace+".")).map(([,t])=>"    "+t),"}",""];
    return {imports:[...imports,'import type { '+[namespace,...root,"Eq"].join(", ")+' } from "'+ctx.relative(scope,"variants")+'";',
      'import type { Variant, '+std+' } from "@rc2ts/host";'],helper};
  }
  return {attrs,render,finish};
}

export function variantConditions(tokens:Row,resolve:Pick<ResolveUse,"recordIndex"|"deriveType"|"isDerive">){
  if(!resolve.recordIndex||!tokens.includes("derive_where")||!tokens.includes("match")||!tokens.includes("From"))return;
  const plan=implementationItems(tokens,["enum","impl","struct"]);
  if(!plan||plan.items.map(e=>e.kind).join()!=="struct,impl,enum,impl,impl,impl,impl")return;
  const {items,groups,notes}=plan,ctx=resolve.recordIndex(),record=pair(items);
  const e=items[2],{row,start}=e.d,name=typeName(row[start+1]),{params,end}=parametersAt(row,start+2);
  need(e.d.vis==="pub"&&params.length===1&&shape(params[0],"@p:Interner")&&row[end]==="{"&&row.at(-1)==="}"&&
    ctx.scope.find([name])?.owner===ctx.scope&&ctx.scope.find([record.name])?.owner===ctx.scope,"local types");
  const param=typeName(params[0][0]),family:Family={name,param,fields:new Map()};
  need(shape(items[3].d.row,"impl<"+param+":Interner>Eq for "+name+"<"+param+">{}"),"Eq marker");
  const cv=unitConversion(ctx,items.slice(5),family),env=inputs(ctx,resolve,groups,record.name,param,cv.unit,cv.wrapper,cv.spec);
  const attrs=env.attrs(e,false),body=row.slice(end+1,-1),entries=parts(body),values=variants(body);
  const before=(item:Entry)=>notes(item.at+1);
  const head=notes(items[0].at),out=[...before(items[0]),...env.attrs(items[0],true).result,...record.fields,...before(items[1]),
    ...record.method,...before(e),...attrs.result,"export type "+name+"<"+param+" extends Interner> = Variant<{"];
  let cursor=end+1;
  for(const [i,v] of [...values.values()].entries()){
    need(!v.fields&&(!v.tuple||v.tuple.length>0&&v.tuple.length<=2)&&v.name!=="constructor","plain tuple variant");
    const types=(v.tuple??[]).map(t=>env.render(t,attrs.active));
    cursor+=entries[i].length+1;
    out.push(...notes(e.at+cursor).map(line=>"    "+line),"    "+v.name+": ["+types.join(", ")+"],");
    const guards:Row=[];
    function validate(t:string,value:string,optional=false){
      if(t.startsWith(record.name+"<")){
        for(const k of [record.a,record.b])validate(t.slice(record.name.length+1,-1),value+"."+k);
      }else if(t.startsWith("Option<"))validate(t.slice(7,-1),value,true);
      else if(t==="usize"||t==="u8"){
        const prefix=optional?value+" !== null && ":"";
        guards.push("if ("+prefix+"!"+t+".try_from("+value+').ok) throw RangeError("invalid '+t+'");');
      }
    }
    types.forEach((t,j)=>validate(t,"a"+j));
    family.fields.set(v.name,{params:types.map(t=>t.startsWith(record.name+"<")?"source."+t:t),guards});
  }
  const methods=new MethodSyntax(items[4].d.row);
  methods.need("impl","<",param,":","Interner",">",name,"<",param,">");
  out.push("}>;","",...before(items[3]),"type impl<"+param+" extends Interner> = Eq<"+name+"<"+param+">>;","",
    ...before(items[4]),...tests(methods,family,values),...before(items[5]),...cv.methods[0],...before(items[6]),...cv.methods[1]);
  const api=env.finish();
  ctx.provide(ctx.scope,"variants",[...api.helper,...variantFunctions(family,false)].join("\n"));
  return [...head,...api.imports,'export { '+name+' } from "'+ctx.relative(ctx.scope,"variants")+'";',"",...out,...notes(Infinity)]
    .join("\n").trimEnd()+"\n";
}
