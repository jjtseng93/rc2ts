import {sameBinding} from "./input-shapes";
import {signature} from "./lint-handler";
import {find,inputMethod,same} from "./query-contract";
import type {RecordBinding,RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import type {Directives} from "./use";

export function linkedInputs(ctx:RecordIndex,d:Directives,api:string){
  const s=ctx.scope;
  const names=new Set(["assert_matches","iter","FieldIdx","VariantIdx","SmallVec","ProjectionElem","UserTypeProjection",
    "UserTypeProjections","AdtDef","UserTypeAnnotationIndex","Symbol"]);
  for(const u of d.uses){
    const resolved=s.find(u.path);
    need(!u.vis&&!u.glob&&!u.extern&&u.local===u.path.at(-1)&&names.delete(u.local)&&resolved&&sameBinding(s.find([u.local]),resolved),
      "unexpected operation import "+u.local);
  }
  need(!names.size&&!d.modules.length&&s.primitive("u64")&&
    ["assert","Box","Some","None","Option","matches","Vec","vec","FnOnce","Iterator"].every(n=>s.prelude(n)),
    "shadowed operation prelude");
  const small=s.find(["SmallVec"]);
  need((small?.owner.id==="smallvec"||small?.external==="smallvec::SmallVec")&&s.find(["iter"])?.external==="core::iter"&&
    s.find(["assert_matches"])?.external==="core::macros::assert_matches","unresolved iterator bindings");
  const adt=find(s,"AdtDef"),info=find(adt.owner,"VariantDef"),variant=find(s,"VariantIdx"),field=find(s,"FieldIdx");
  const base=find(s,"UserTypeAnnotationIndex"),symbol=find(s,"Symbol");
  need(variant.indexType&&field.indexType&&base.indexType,"numeric projections");
  same(adt.owner,"VariantIdx",variant);
  same(info.owner,"Symbol",symbol);
  signature(info.owner,"pub name:Symbol,");
  inputMethod(ctx,adt.owner,"impl<'tcx> AdtDef<'tcx>","fn variant(self,idx:VariantIdx)->&'tcx VariantDef");
  const record=find(s,"UserTypeProjection"),mir=record.owner,elem=find(s,"ProjectionElem");
  same(mir,"UserTypeProjections",find(s,"UserTypeProjections"));
  same(mir,"UserTypeAnnotationIndex",base);
  same(mir,"ProjectionElem",elem);
  signature(mir,"pub struct UserTypeProjections{pub contents:Vec<UserTypeProjection>,}");
  signature(mir,"pub struct UserTypeProjection{pub base:UserTypeAnnotationIndex,pub projs:Vec<ProjectionKind>,}");
  signature(find(mir,"ProjectionKind").owner,"pub type ProjectionKind=ProjectionElem<(),()>;");
  same(elem.owner,"FieldIdx",field);
  same(elem.owner,"VariantIdx",variant);
  same(elem.owner,"Symbol",symbol);
  signature(elem.owner,"pub enum ProjectionElem<V,T>{Deref,Field(FieldIdx,T),Index(V),");
  signature(elem.owner,"Subslice{from:u64,to:u64,from_end:bool,},");
  signature(elem.owner,"Downcast(Option<Symbol>,VariantIdx),");

  need(symbol.symbolType&&field.owner===variant.owner,"projection keys");
  const indices=(...bindings:RecordBinding[])=>ctx.provide(bindings[0].owner,"indices",
    'import { Index, newtype_index } from "@rc2ts/collections";\n'+bindings.map(b=>{
      need(b.indexMax,"missing index bound");
      return "export type "+b.name+" = Index<"+JSON.stringify(b.owner.id+"::"+b.name)+">;\n"+
        "export const "+b.name+" = newtype_index<"+b.name+">("+b.indexMax+");\n";
    }).join(""));
  const abi=indices(field,variant),index=indices(base);
  const sym=ctx.contractType(symbol,"export type Symbol = string;\n");
  const ty=ctx.provide(info.owner,"projection",`import type { VariantIdx } from "${abi}";
import type { Symbol } from "${sym}";
export type { UserTypeAnnotationIndex } from "${index}";
export interface AdtDef { variant(id: VariantIdx): { readonly name: Symbol } }
`);
  const projection=ctx.provide(mir,"projection",`import type { Cases, u64 } from "@rc2ts/compat";
import type { FieldIdx, VariantIdx } from "${abi}";
import type { Symbol } from "${sym}";
import type { UserTypeAnnotationIndex } from "${index}";
export type ProjectionElem = Cases<{
    Index: [null],
    Deref: [],
    Subslice: { from: u64, to: u64, from_end: boolean },
    Field: [FieldIdx, null],
    Downcast: [Symbol | null, VariantIdx],
}>;
export const ProjectionElem = {
    Index() { return {tag:"Index", data:null, from:undefined, to:undefined, from_end:undefined} as const; },
    Deref: {tag:"Deref", data:undefined, from:undefined, to:undefined, from_end:undefined} as const,
    Subslice({from,to,from_end}: {from:u64, to:u64, from_end:boolean}) {
        return {tag:"Subslice", data:undefined, from, to, from_end} as const;
    },
    Field(field: FieldIdx) {
        const data:[FieldIdx,null] = [field,null];
        return {tag:"Field", data, from:undefined, to:undefined, from_end:undefined} as const;
    },
    Downcast(name: Symbol|null, variant: VariantIdx) {
        const data:[Symbol|null,VariantIdx] = [name,variant];
        return {tag:"Downcast", data, from:undefined, to:undefined, from_end:undefined} as const;
    },
};
export interface UserTypeProjection { base: UserTypeAnnotationIndex; projs: ProjectionElem[] }
export interface UserTypeProjections { contents: UserTypeProjection[] }
`);
  ctx.provide(s,"api",`import { std } from "@rc2ts/compat";
export { type Cases, type u64, Some, None, Box, type Option, assert } from "@rc2ts/compat";
export const iter = std.iter;
export function assert_matches(value: {tag:string}|null, expected: string|null) {
    if (value === null || value.tag !== expected) throw Error("unexpected variant");
}
${api}`);
  return {local:ctx.relative(s,"api"),abi,projection,ty,sym};
}
