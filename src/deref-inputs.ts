// MIR owned places extend interned projection lists through TyCtxt. Keep
// slices borrowed during iteration and intern only the final concatenation.
import {signature} from "./lint-handler";
import {find,same,inputMethod} from "./query-contract";
import {enumChoices} from "./walk-types";
import {placeExtensions} from "./owned-projections";
import {queueVisitor} from "./patch-assignments";
import type {RecordIndex} from "./record-index";
import type {Directives} from "./use";
import {need} from "./traversal-model";

export function derefInputs(ctx:RecordIndex,d:Directives){
  const {s,mir,op,patch,data,ty,forInputs}=queueVisitor(ctx,d,[
    "rustc_middle::mir::visit::PlaceContext","rustc_middle::mir::visit::NonUseContext::VarDebugInfo"
  ]);
  const visit=find(s,"MutVisitor").owner;
  same(s,"PlaceContext",find(visit,"PlaceContext"));
  for(const key of ["LocalInfo","PlaceRef","ProjectionElem","WithRetag"])same(s,key,find(mir,key));
  for(const [b,k] of [["LocalInfo","DerefTemp"],["LocalInfo","Boring"],["ProjectionElem","Deref"],["WithRetag","No"],["visit::NonUseContext","VarDebugInfo"]]){
    const v=enumChoices(find(s,b)).get(k);
    need(v&&!v.fields&&!v.tuple,"unit variant "+k);
  }
  signature(find(s,"TyCtxt").owner,"place_elems:pub mk_place_elems(PlaceElem<'tcx>),");
  inputMethod(ctx,op,"impl<'tcx> Place<'tcx>","fn iter_projections(self,)->impl Iterator<Item=(PlaceRef<'tcx>,PlaceElem<'tcx>)>+DoubleEndedIterator");
  inputMethod(ctx,op,"impl<'tcx> PlaceRef<'tcx>","fn ty<D>(&self,local_decls:&D,tcx:TyCtxt<'tcx>)->PlaceTy<'tcx> where D:?Sized+HasLocalDecls<'tcx>,");
  const syntax=find(s,"Operand").owner;
  for(const variant of ["CopyForDeref(Place<'tcx>),","Use(Operand<'tcx>,WithRetag),","Copy(Place<'tcx>),"])signature(syntax,variant);
  // Both source methods only produce immutable prefixes and Copy elements.
  // The loop below consumes the complete sequence before replacing the place.
  signature(op,`pub fn iter_projections(self,)->impl Iterator<Item=(PlaceRef<'tcx>,PlaceElem<'tcx>)>+DoubleEndedIterator{
    self.as_ref().iter_projections()
  }`);
  signature(op,`pub fn iter_projections(self,)->impl Iterator<Item=(PlaceRef<'tcx>,PlaceElem<'tcx>)>+DoubleEndedIterator{
    self.projection.iter().enumerate().map(move |(i,proj)|{
      let base=PlaceRef{local:self.local,projection:&self.projection[..i]};
      (base,*proj)
    })
  }`);
  placeExtensions(mir);
  const queue=ctx.relative(patch,"inputs");
  const contract=`export type LocalDecls<T>=readonly m.LocalDecl<T>[];
export type Location=m.Location;
type PlaceElem<T>=m.PlaceElem<T>;
export type TyCtxt<T>=Ctx<T>&m.PlaceInterner<T>;
export type Prefix<T>=m.PlaceRef<T>&{ty(locals:LocalDecls<T>,tcx:TyCtxt<T>):{ty:m.Ty<T>}};
export type InputPlace<T>=m.Place<T>&{
    iter_projections():{enumerate():ReadonlyArray<{idx:number,p_ref:Prefix<T>,p_elem:PlaceElem<T>}>};
};
type Places<T,L> = T extends m.Place<L> ? T & InputPlace<L> :
    T extends number|string|symbol|bigint|boolean ? T :
    T extends (...args:never[])=>unknown ? T :
    T extends object ? { [K in keyof T]: Places<T[K],L> } : T;
export type Block<T>=p.BasicBlockData<T>&Places<m.BasicBlockData<T>,T>;
export interface Body<T> extends p.Body<T>{
    basic_blocks:Omit<p.Body<T>["basic_blocks"],"as_mut_preserves_cfg">&{as_mut_preserves_cfg():Block<T>[]};
}
`;
  ctx.provide(s,"api",`import type * as m from "${data}";
import * as p from "${queue}";
import type {TyCtxt as Ctx} from "${ty}";
import {Rvalue as Value} from "${data}";
export {type bool} from "@rc2ts/compat";
export {Place,WithRetag,Operand} from "${data}";
export {BasicBlock} from "${queue}";
export {MutVisitor} from "${forInputs(contract)}";
export {type PlaceContext,NonUseContextKind as NonUseContext} from "@/rustc_middle/mir/visit/walk";
${contract}export const LocalInfo={DerefTemp:{tag:"DerefTemp"},Boring:p.LocalInfo.Boring} as const;
export const Rvalue={
    Use:Value.Use,
    CopyForDeref<T>(place:m.Place<T>):m.Rvalue<T>{const out={kind:"CopyForDeref" as const,Use:undefined,CopyForDeref:place};return out;}
};
`);
  return {api:ctx.relative(s,"api"),patch:ctx.relative(patch)};
}
