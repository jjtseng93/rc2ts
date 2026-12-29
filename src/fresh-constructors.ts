import {basename} from "node:path";
import {read} from "./choice-head";
import {definition} from "./expansion-bridge";
import {signature,variantTags} from "./lint-handler";
import {members} from "./receiver-types";
import type {RecordIndex,RecordScope} from "./record-index";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";

// Project only the constructors used by an inference folder. A cache hit
// returns the interned object without invoking intern_infer.
export function freshTypes(ctx:RecordIndex,owner:RecordScope){
  const cases=["","_int","_float"],scalars=["Int","Uint","Float"];
  const impl=owner.source().implementations.filter(({row})=>row.slice(0,row.indexOf("{")).join("")==="impl<'tcx>Ty<'tcx>");
  const names=new Set(["new_infer",...cases.map(c=>"new_fresh"+c),...scalars.map(x=>"new_"+x.toLowerCase())]);
  const source:string[]=[],methods:string[]=[],fields:string[]=[],matchers:string[]=[];
  const kinds=definition(owner,"ir::TyKind","enum","rustc_type_ir::ty_kind");
  const ast=definition(kinds,"IntTy","enum","rustc_ast_ir");
  const target=ctx.load(ast);
  for(const {row} of impl)for(const m of members(row,row.indexOf("{"))){
    const name=m.row[m.start+1];
    if(!names.delete(name))continue;
    need(m.vis==="pub"&&m.attrs.every(a=>a.join("")==="inline"),"fresh type constructor");
    source.push(m.row.join(" "));
    const body=m.row.slice(m.start);
    if(name==="new_infer"){
      read(body,"fn new_infer(tcx:TyCtxt<'tcx>,infer:ty::InferTy)->Ty<'tcx>{tcx.interners.intern_infer(infer)}");
      methods.push(`    new_infer(tcx:TyCtxt,infer:ty.InferTy):Value{
        return tcx.interners.intern_infer(infer)
    }`);
    }else if(name.startsWith("new_fresh")){
      const i=cases.indexOf(name.slice("new_fresh".length)),fresh=["FreshTy","FreshIntTy","FreshFloatTy"][i];
      const field="infer_fresh"+cases[i]+"_tys";
      read(body,`fn ${name}(tcx:TyCtxt<'tcx>,n:u32)->Ty<'tcx>{
        tcx.types.${field}.get(n as usize).copied().unwrap_or_else(||Ty::new_infer(tcx,ty::${fresh}(n)))
      }`);
      fields.push(`    readonly ${field}:readonly Ty[]`);
      methods.push(`    ${name}(tcx:TyCtxt,n:u32):Value{
        return tcx.types.${field}.at(n)??Ty.new_infer(tcx,ty.Fresh.${fresh.slice(5)}(n))
    }`);
    }else{
      const type=scalars.find(x=>"new_"+x.toLowerCase()===name)!+"Ty";
      definition(owner,"ty::"+type,"enum",ast.id);
      const tags=variantTags(ast,type);
      need(target?.includes(tags),"translated primitive tags "+type);
      const variants=tags.split("\n").slice(1,-1).filter(x=>x.trim()).map(x=>x.trim().replace(",",""));
      const {v:[v]}=read(body,`fn ${name}(tcx:TyCtxt<'tcx>,@v:ty::${type})->Ty<'tcx>{
        use ty::${type}::*;
        match @v{${variants.map(n=>n+"=>tcx.types."+n.toLowerCase()+",").join("")}}
      }`);
      for(const n of variants)fields.push("    readonly "+n.toLowerCase()+":Ty");
      matchers.push(`    export function match${type}<R>(value:${type},arms:{${variants.map(n=>n+"():R").join(";")}}):R{
        switch(value){
${variants.map(n=>`            case ${type}.${n}:return arms.${n}()`).join("\n")}
        }
        throw Error("invalid ${type}")
    }`);
      methods.push(`    ${name}(tcx:TyCtxt,${v}:ty.${type}):Value{
        return ty.match${type}(${v},{
${variants.map(n=>`            ${n}:()=>tcx.types.${n.toLowerCase()},`).join("\n")}
        })
    }`);
    }
  }
  need(!names.size,"incomplete primitive constructors");
  const file=basename(owner.file,".rs");
  const ts=`import {ty,type Ty as Value,type TyCtxt,type u32} from "./${file}.infer"
export const Ty={
${methods.join(",\n")}
}
`;
  checkSimilarity(owner.id+"::infer","use crate::ty::{self,Ty,TyCtxt};impl<'tcx>Ty<'tcx>{"+source.join("\n")+"}",ts);
  return {spec:ctx.provide(owner,"fresh",ts),fields:fields.join("\n"),ast:ctx.link(ast),matchers:matchers.join("\n")};
}

export function freshConsts(ctx:RecordIndex,ct:RecordScope,kinds:RecordScope){
  signature(definition(ct,"Interner","trait","rustc_type_ir::interner"),"fn mk_ct_from_kind(self,kind:ConstKind<Self>)->Const<Self>;");
  definition(ct,"InferConst","enum",kinds.id);
  definition(ct,"ConstKind","enum",kinds.id);
  const a="pub fn new(interner:I,kind:ConstKind<I>)->Self{interner.mk_ct_from_kind(kind)}";
  const b="pub fn new_infer(interner:I,infer:InferConst)->Self{Self::new(interner,ConstKind::Infer(infer))}";
  const impl=ct.source().implementations.filter(({row})=>row.slice(0,row.indexOf("{")).join("")==="impl<I:Interner>Const<I>");
  need(impl.length===1,"constant inherent methods");
  const row=impl[0].row;
  const methods=[...members(row,row.indexOf("{"))].filter(m=>["new","new_infer"].includes(m.row[m.start+1]));
  need(methods.length===2&&methods.every(m=>m.vis==="pub"&&m.attrs.every(a=>a.join("")==="inline")),"constant constructor visibility");
  for(const [i,method] of methods.entries())read(method.row.slice(method.start-1),i?b:a);
  const code=`import {Interner,ConstKind,InferConst} from "./${basename(ct.file,".rs")}.infer"
export const Const={
    new<I extends Interner>(interner:I,kind:ConstKind<I>){
        return interner.mk_ct_from_kind(kind)
    },
    new_infer<I extends Interner>(interner:I,infer:InferConst){
        return Const.new(interner,ConstKind.Infer(infer))
    }
}
`;
  checkSimilarity(ct.id+"::new_infer","use crate::{Interner,ConstKind,InferConst};impl<I:Interner>Const<I>{"+a+b+"}",code);
  const input=ctx.provide(ct,"infer",`${variantTags(kinds,"ConstKind","ConstTag")}
${variantTags(kinds,"InferConst","InferTag")}
export interface InferConst {readonly tag:InferTag;readonly vid:number}
export interface Interner {
    readonly Const:unknown
    mk_ct_from_kind(k:ConstKind<this>):this["Const"]
}
export type ConstKind<I extends Interner>={tag:ConstTag.Infer;value:InferConst}
export const ConstKind={
    Infer(value:InferConst){return {tag:ConstTag.Infer as const,value}}
}
`);
  return {spec:ctx.provide(ct,"fresh",code),input};
}
