// Validate a generic enum's dependencies in the original Rust namespace.
// An external payload supplies Debug itself, including its writer errors.
// Derives describe the data and bounds; this does not implement a codec.
import {sameBinding} from "./input-shapes";
import {parametersAt,parts,type Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {decl,formals,types} from "./receiver-types";
import {pathAt,typeName} from "./record-fields";
import {attributes,type RecordBinding,type RecordIndex} from "./record-index";
import {shape} from "./record-repetitions";
import {need} from "./traversal-model";
import type {ResolveUse,Use} from "./use";

function debugBinding(b:RecordBinding){
  const d=decl(b);
  if(d.attrs.some(a=>a[0]==="derive_where"&&parts(a.slice(2,a.indexOf(";"))).some(t=>shape(t,"Debug")))){
    const macro=b.owner.find(["derive_where"]);
    need(macro?.kind==="macro"&&macro.owner.id==="derive_where","Debug derive");
    return;
  }
  need(b.owner.source().implementations.some(({row})=>{
    const i=row.indexOf("for");
    return i>2&&row[i-1]==="Debug"&&row[i-2]==="::"&&row[i-3]==="fmt"&&row[i+1]===b.name&&
      row.some((t,j)=>t==="fn"&&shape(row.slice(j,row.indexOf("{",j)),"fn fmt(&self,@f:&mut fmt::Formatter<'_>)->fmt::Result"));
  }),"Debug implementation for "+b.name);
}

export function debugInputs(ctx:RecordIndex,uses:Use[],resolver:Pick<ResolveUse,"isDerive"|"deriveType">,locals:Set<string>){
  const {scope}=ctx,imports=new Map<string,RecordBinding>(),used=new Set<string>();
  let namespace="";
  const derives=new Map<string,Row>();
  for(const u of uses){
    const b=scope.find([u.local]),name=typeName(u.local);
    need(!u.glob&&b&&!imports.has(name)&&!locals.has(name)&&!["Eq","Arms","DebugPayload","Variant","variant","write","source"].includes(name),"unique enum import "+name);
    if(u.selfImport){
      need(!namespace&&shape(u.path,"crate")&&b.kind==="mod"&&b.owner===scope.parent?.(),"local crate namespace");
      namespace=name;
    }else need(sameBinding(scope.find(u.path),b)&&name===u.path.at(-1),"enum path "+name);
    if(b.kind==="macro"){
      const dep=resolver.deriveType?.(u);
      need(dep&&dep.name===b.name&&dep.attribute===(b.name==="derive_where"),"verified macro "+name);
      const group=derives.get(dep.spec)??[];
      group.push(name);
      derives.set(dep.spec,group);
    }
    imports.set(name,b);
  }
  function lookup(name:string){
    const b=imports.get(name);
    need(b,"enum input "+name);
    used.add(name);
    return b;
  }
  const interner=lookup("Interner"),fmt=lookup("fmt");
  need(interner.kind==="trait"&&interner.owner.local&&namespace&&fmt.kind==="mod"&&
    (fmt.external==="alloc::fmt"||fmt.external==="core::fmt")&&scope.prelude("Eq")&&scope.prelude("write"),"formatting imports");
  const members=new Set<string>(),external=new Map<string,string>(),qualified=new Map<string,string>();
  function associated(name:string){
    const fields=decl(interner).row,i=fields.findIndex((t,k)=>t==="type"&&fields[k+1]===name);
    need(i>=0&&fields[i+2]===":"&&shape(fields.slice(i+4,i+8),"<Self>;"),"associated interner type");
    const bound=fields[i+3],b=interner.owner.find([bound]);
    need(b?.kind==="trait"&&b.owner.local,"associated trait "+bound);
    const bounds=decl(b).row;
    if(!bounds.slice(0,bounds.indexOf("{")).includes("Debug")||bound==="SpecificDefId"){
      signature(b.owner,"pub trait "+bound+"<I:Interner,Local=<I as Interner>::LocalDefId>:DefId<I,Local>+Into<I::DefId>+TryFrom<I::DefId,Error:std::fmt::Debug>");
      signature(b.owner,"pub trait DefId<I:Interner,Local=<I as Interner>::LocalDefId>:Copy+Debug+Hash+Eq+TypeFoldable<I>");
    }
    members.add(typeName(name));
  }
  function declaration(attrs:Row[],param:string){
    const active=new Set<string>();
    for(const a of attrs){
      if(a[0]==="derive_where"){
        const b=lookup(a[0]);
        need(b.kind==="macro"&&b.owner.id==="derive_where"&&shape(a,"derive_where(Clone,Copy,Hash,PartialEq;"+param+":Interner)")&&
          !active.has(a[0]),"derive_where declaration");
        active.add(a[0]);
      }else{
        need(a[0]==="derive"&&a[1]==="("&&a.at(-1)===")","enum attribute");
        for(const derive of parts(a.slice(2,-1))){
          const name=derive[0],b=lookup(name);
          need(derive.length===1&&b.kind==="macro"&&resolver.isDerive?.(name,[])&&!active.has(name)&&
            (b.owner.id==="rustc_macros"&&["Encodable_NoContext","Decodable_NoContext","StableHash_NoContext"].includes(name)||
             b.owner.id==="rustc_type_ir_macros"&&["TypeFoldable_Generic","TypeVisitable_Generic","GenericTypeVisitable"].includes(name)),"verified enum derive "+name);
          active.add(name);
        }
      }
    }
    need(active.has("derive_where"),"PartialEq derive");
    return active;
  }
  function payload(row:Row,param:string,active:Set<string>){
    const meta=attributes(row),seen=new Set<string>();
    for(const a of meta.attrs){
      need(!seen.has(a[0])&&(shape(a,"type_foldable(identity)")||shape(a,"type_visitable(ignore)"))&&
        [...active].some(n=>n!=="derive_where"&&resolver.isDerive?.(n,[],a[0])),"field derive helper");
      seen.add(a[0]);
    }
    function parse(r:Row,depth:number):string{
      const {path,end}=pathAt(r),{params,end:stop}=parametersAt(r,end);
      need(stop===r.length&&path.length<=2,"payload type");
      if(path[0]===param){
        need(!params.length,"type parameter arguments");
        if(path.length===1){need(depth>0,"naked interner payload");return param;}
        associated(path[1]);
        return param+"["+JSON.stringify(path[1])+"]";
      }
      const name=typeName(path.at(-1)!);
      need(params.length>0&&shape(params[0],param),"interner parameter");
      if(path.length===1&&locals.has(name)){
        need(!depth&&params.length===1,"nested enum");
        return name+"<"+param+">";
      }
      const qualifiedType=path.length===2;
      if(qualifiedType)need(lookup(path[0]).kind==="mod"&&path[0]===namespace,"payload namespace");
      const b=qualifiedType?scope.find(path):lookup(name);
      need(b?.owner.local&&b.kind==="struct"&&b.name===name&&decl(b).vis==="pub","input record "+name);
      const formal=formals(b).params;
      need(formal.length>=params.length&&formal.slice(params.length).every(r=>r[1]==="=")&&
        formal[0][1]===":"&&sameBinding(b.owner.find([formal[0][2]]),interner),"payload generic arity");
      if(!depth)debugBinding(b);
      const keys=params.map((_,i)=>"T"+i);
      const line="type "+name+types(keys)+" = DebugPayload<"+JSON.stringify(name)+", ["+keys.join(", ")+"]>;";
      const table=qualifiedType?qualified:external;
      need(!table.has(name)||table.get(name)===line,"consistent payload application");
      table.set(name,line);
      return path.join(".")+types(params.map(t=>parse(t,depth+1)));
    }
    return parse(row.slice(meta.end),0);
  }
  function finish(){
    need(imports.size===used.size,"consumed data imports");
    return {
      derives:[...derives].map(([spec,names])=>"import type { "+names.join(", ")+" } from "+JSON.stringify(spec)+";"),
      names:[namespace,...[...imports.keys()].filter(n=>external.has(n)||n==="Interner"),"Eq"],
      lines:['export type Eq<T> = { readonly trait: "core::cmp::Eq"; readonly Self: T };',"export interface Interner {",...[...members].map(name=>'    readonly '+name+': DebugPayload<"'+name+'">;'),"}",
        ...[...external.values()].map(line=>"export "+line),"export declare namespace "+namespace+" {",
        ...[...qualified.values()].map(line=>"    "+line),"}",""]
    };
  }
  return {declaration,payload,finish};
}
