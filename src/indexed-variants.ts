// Indexed data families. Parse each enum, record and impl in its own
// right. A tuple Debug arm must convert the index type of that exact
// variant. Named capture expressions are checked against matching fields.
import {basename} from "node:path";
import {implementationItems} from "./associated-impl-syntax";
import {bind,inside,read} from "./choice-head";
import {definition,distinct} from "./expansion-bridge";
import {formatApi,type Formats} from "./indexed-variant-format";
import {sameBinding} from "./input-shapes";
import {attributeComment} from "./item-attributes";
import {close,parts,type Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {arms,pattern} from "./query-patterns";
import {quotedIndices} from "./quoted-indices";
import {members} from "./receiver-types";
import {indent,stringToken} from "./record-code";
import {memberName,recordFields,typeName,variants,type Field,type Variant} from "./record-fields";
import {sequenceDerives} from "./record-sequences";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";

type Model={name:string,derived:boolean,variants:Map<string,Variant>,unit:boolean};
type Family={types:Map<string,number>,models:Map<string,Model>,formats:Formats,indices:Map<string,{name:string;debug:string}>};
function ty(row:Row,s:Family,param?:string):string{
  const [n]=row;
  if(param&&n===param&&row.length===1)return param;
  const arity=s.types.get(n);
  need(arity!==undefined,"unknown indexed type "+n);
  if(!arity){need(row.length===1,"unexpected type parameters");return n;}
  need(row[1]==="<"&&close(row,1)===row.length-1,"indexed type arguments");
  const params=parts(row.slice(2,-1));
  need(params.length===arity,"indexed type arity");
  if(n==="IndexVec"||n==="FxIndexMap")need(params[0].length===1&&
    (s.indices.has(params[0][0])||params[0][0]===param),"non-index key");
  return n+"<"+params.map(p=>ty(p,s,param)).join(", ")+">";
}
function record(fields:Map<string,Field>,s:Family,vis:string,param?:string){
  return [...fields.values()].map(f=>{
    need(f.vis===vis&&!f.initial,"record field");
    return memberName(f.name)+": "+ty(f.type,s,param);
  });
}
function variant(v:Variant,s:Family){
  typeName(v.name);
  if(v.tuple){
    need(v.tuple.length===1&&v.tuple[0].length===1&&s.indices.has(v.tuple[0][0]),"one indexed payload");
    return ty(v.tuple[0],s);
  }
  if(v.fields)return "{ "+record(v.fields,s,"").join(", ")+" }";
  return "void";
}

function debug(row:Row,s:Family,m:Model){
  const a=read(row,"impl Debug for @name{fn fmt(&self,@f:&mut Formatter<'_>)->fmt::Result{match self @@body}}",{name:[m.name]});
  const f=typeName(a.f[0]),left=new Set(m.variants.keys());
  need(!s.formats.debug.has(m.name)&&!m.derived&&!m.unit,"debug implementation");
  s.formats.debug.add(m.name);
  const code=["impl.Debug_for"+m.name+" = function fmt(self, "+f+": Formatter): fmt.Result {","    switch (self.tag) {"];
  for(const {patterns,body} of arms(inside(a.body))){
    const p=patterns[0],path=p[0];
    need(patterns.length===1&&(path===m.name||path==="Self"),"debug variant path");
    const {name,names}=pattern(p,{path,variants:m.variants}),v=m.variants.get(name)!;
    distinct([f,"self","write",...names.map(n=>n.name)]);
    need(left.delete(name),"duplicate debug arm");
    const branch='        case "'+name+'": ';
    if(v.tuple){
      const index=v.tuple[0][0];
      const b=read(body,"@f.debug_tuple(@@text).field(&@id.as_u32()).finish()",{f:[f]});
      need(names.length===1&&names[0].name===b.id[0]&&index!==f,"index argument");
      const text=stringToken(b.text[0]);need(text!==undefined,"debug tuple label");
      code.push(branch+"return "+f+".debug_tuple("+JSON.stringify(text)+").field("+index+".as_u32(self."+name+")).finish()");
      continue;
    }
    const text=stringToken(read(body,"write!(@f,@@text)",{f:[f]}).text[0]);
    need(text!==undefined&&!/[{}]/.test(text.replaceAll(/\{\w+:\?\}/g,"")),"debug format syntax");
    const slots=[...text.matchAll(/\{(\w+):\?\}/g)].map(x=>x[1]);
    need(names.length===slots.length&&slots.every((x,i)=>x===names[i].name),"debug captures");
    const call="return write("+f+", "+JSON.stringify(text)+(slots.length?", "+slots.join(", "):"")+")";
    if(v.fields){
      const [t,u]=[...v.fields.values()].map(field=>field.type.join(""));
      if(slots.length===2){
        const model=s.models.get(t);
        need(model?.derived&&!model.unit&&u==="HirId"&&(!s.formats.record||s.formats.record===model),"borrowed debug input");
        s.formats.record=model;
      }else{
        const idx=s.indices.get(t);
        need(slots.length===1&&idx&&(!s.formats.index||s.formats.index===idx),"index debug input");
        s.formats.index=idx;
      }
      code.push(branch+"{","            let { "+slots.join(", ")+" } = self."+name,"            "+call,"        }");
    }else code.push(branch+call);
  }
  need(!left.size,"non-exhaustive Debug match");
  return [...code,"    }","}"];
}
function predicates(row:Row,m:Model){
  const out=["export const "+m.name+(m.unit?"Methods":"")+" = {"],seen=new Set<string>();
  for(const d of members(row,2)){
    const a=read(d.row,"pub fn @op(&self)->bool @@body"),op=memberName(a.op[0]);
    need(!seen.has(op)&&!m.variants.has(op),"duplicate predicate");
    seen.add(op);
    out.push("    "+op+"(self: "+m.name+"): bool {");
    if(m.unit){
      const key=read(inside(a.body),"matches!(self,Self::@key)").key[0];
      need(m.variants.has(key),"undeclared discriminant");
      out.push("        return self === "+m.name+"."+key,"    },");
    }else{
      const body=read(inside(a.body),"match self @@arms"),left=new Set(m.variants.keys());
      out.push("        switch (self.tag) {");
      for(const arm of arms(inside(body.arms))){
        const {key}=read(arm.patterns[0],"@name::@key{..}",{name:[m.name]});
        need(arm.patterns.length===1&&m.variants.get(key[0])?.fields&&left.delete(key[0])&&
          arm.body.length===1&&["true","false"].includes(arm.body[0]),"boolean match arm");
        out.push('            case "'+key[0]+'": return '+arm.body[0]);
      }
      need(!left.size,"non-exhaustive predicate");
      out.push("        }","    },");
    }
  }
  need(seen.size,"empty index predicates");
  return [...out,"}"];
}

export function indexedVariants(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!["newtype_index","debug_tuple","enum","TyEncodable","TyDecodable","matches"].every(t=>tokens.includes(t)))return;
  const plan=implementationItems(tokens,["enum","struct","impl","!"]);
  if(!plan)return;
  const ctx=resolve.recordIndex(),scope=ctx.scope,stem=basename(scope.file,".rs");
  const {items,groups,notes}=plan,calls=items.filter(i=>i.kind==="rustc_index");
  if(!calls.length||!items.some(i=>i.kind==="enum"))return;
  const derive=new Set<string>();
  const required=new Set(["fmt","Debug","Formatter","FxIndexMap","Idx","IndexVec","Span","HirId","StableHash","TyEncodable","TyDecodable"]);
  for(const u of groups.flat()){
    need(!u.glob&&required.delete(u.local),"unverified variant import");
    const b=scope.find(u.path);
    need(b&&sameBinding(scope.find([u.local]),b),"variant import "+u.local);
  }
  need(!required.size&&scope.find(["fmt"])?.external==="alloc::fmt"&&scope.find(["Debug"])?.external==="core::fmt::Debug"&&
    scope.find(["Formatter"])?.external==="core::fmt::Formatter"&&scope.find(["fmt","Result"])?.external==="core::fmt::Result","fmt imports");
  need(["bool","u32","u64"].every(t=>scope.primitive(t))&&["Option","Vec","matches","write"].every(t=>scope.prelude(t))&&
    !scope.macro(["write"])&&!scope.macro(["matches"]),"builtin prelude");
  signature(definition(scope,"FxIndexMap","type","rustc_data_structures::fx"),"pub type FxIndexMap<K,V>=indexmap::IndexMap<K,V,FxBuildHasher>;");
  definition(scope,"Idx","trait","rustc_index::idx");
  signature(definition(scope,"IndexVec","struct","rustc_index::vec"),"pub struct IndexVec<I:Idx,T>{pub raw:Vec<T>,_marker:PhantomData<fn(&I)>,}");
  signature(definition(scope,"Span","struct","rustc_span::span_encoding"),"pub struct Span(u64);");
  const hir=definition(scope,"HirId","struct","rustc_hir_id");
  signature(hir,"pub struct HirId{pub owner:OwnerId,pub local_id:ItemLocalId,}");
  signature(hir,"impl Debug for HirId {fn fmt(&self,f:&mut fmt::Formatter<'_>)->fmt::Result{");
  const quoted=quotedIndices(ctx,["rustc_index","newtype_index"],calls.map(i=>read(i.d.row,"rustc_index::newtype_index!@@body").body),true);
  const imports=["fmt","Formatter","FxIndexMap","HirId","Idx","IndexVec","Span","Variant","impl","write","Option","u32","u64","Vec","bool"];
  const names=quoted.parts.flatMap(v=>[v.name,...v.constants]);
  const s:Family={models:new Map(),indices:new Map(quoted.parts.map(i=>[i.name,i])),formats:{debug:new Set()},
    types:new Map([["bool",0],["u32",0],["u64",0],["HirId",0],["Span",0],["Option",1],["IndexVec",2],["FxIndexMap",2],["Vec",1]])};
  for(const name of quoted.names)s.types.set(name,0);
  const code=new Map<number,Row>(),declared:Row=[];
  for(const {kind,d} of items){
    if(kind!=="enum"&&kind!=="struct")continue;
    const row=d.row.slice(d.start),name=typeName(row[1]),open=row.indexOf("{");
    need(d.vis==="pub"&&open>=2&&row.at(-1)==="}","public indexed declaration");
    declared.push(name);
    sequenceDerives(scope,d.attrs,derive);
    s.types.set(name,Number(open!==2));
    if(kind==="enum"){
      need(open===2,"nongeneric index variant");
      const xs=variants(row.slice(3,-1));
      const unit=[...xs.values()].every(v=>!v.fields&&!v.tuple);
      s.models.set(name,{name,derived:d.attrs.some(a=>a[0]==="derive"&&a.includes("Debug")),variants:xs,unit});
    }
  }
  distinct([...declared,...imports,...names]);
  need(derive.size===3,"unverified indexed derivation");
  const impls=new Set<string>();
  for(const {kind,d,at} of items){
    const row=d.row.slice(d.start),n=row[1];
    if(kind==="enum"){
      const model=s.models.get(n)!;
      const rows=[...model.variants.values()];
      code.set(at,model.unit?["export enum "+n+" {",...rows.map(v=>indent(typeName(v.name)+",")),"}"]:
        ["export type "+n+" = Variant<{",...rows.map(v=>indent(v.name+": "+variant(v,s)+",")),"}>"]);
    }else if(kind==="struct"){
      const open=row.indexOf("{"),param=open===2?undefined:typeName(read(row.slice(2,open),"<@id:Idx>").id[0]);
      need(!param||!s.types.has(param),"shadowed index parameter");
      const fields=record(recordFields(row.slice(open+1,-1)),s,"pub",param);
      code.set(at,["export interface "+n+(param?"<"+param+" extends Idx>":"")+" {",...fields.map(f=>indent(f+",")),"}"]);
    }else if(kind==="impl"){
      const impl=n==="Debug",model=s.models.get(impl?row[3]:n);
      need(model&&!d.start,"local indexed impl");
      if(!impl){
        need(!impls.has(n),"duplicate predicate implementation");
        impls.add(n);
      }
      code.set(at,impl?debug(row,s,model):predicates(row,model));
    }else need(kind==="rustc_index","unexpected indexed item");
  }
  const out=['import { '+imports.join(", ")+' } from "./'+stem+'.api"',
    'import { '+names.join(", ")+' } from "'+quoted.path+'"',""];
  let i=0;
  for(const {kind,d,at} of items){
    out.push(...notes(at+d.row.length));
    if(kind==="rustc_index"){
      const field=quoted.parts[i++];
      out.push("export { "+[field.name,...field.constants,...i===calls.length?["impl"]:[]].join(", ")+" }");
    }else{
      out.push(...d.attrs.map(a=>attributeComment(["#","[",...a,"]"])),...code.get(at)!);
    }
    out.push("");
  }
  ctx.provide(scope,"api",formatApi(stem,s.formats));
  return [...out,...notes(Infinity)].join("\n").trimEnd()+"\n";
}
