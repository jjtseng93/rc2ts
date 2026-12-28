import {requireCode} from "./jit-lanes";
import {find,inputMethod,same} from "./query-contract";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import type {Directives} from "./use";

// The body owns the cached order. Edge selection belongs to the caller's
// terminator or monomorphization context, including its lazy reverse cursor.
export function blockOrderInputs(ctx:RecordIndex,d:Directives){
  const s=ctx.scope,u=d.uses[0];
  need(d.uses.length===1&&!u.vis&&!u.extern&&u.glob&&u.path.join("::")==="super"&&!d.modules.length,
    "expected inherited graph bindings");
  need(["Vec","vec","Some","None","Option","Iterator","IntoIterator","DoubleEndedIterator","ExactSizeIterator"].every(k=>s.prelude(k))&&
    s.primitive("usize"),"shadowed iterator prelude");
  const owner=find(s,"Body").owner,t=owner.source().tokens;
  for(const name of ["BasicBlock","BasicBlockData","START_BLOCK","DenseBitSet","IndexSlice","TyCtxt","Instance","BasicBlocks","Terminator"])
    same(owner,name,find(s,name));
  const seed=t[requireCode(t,"pub struct BasicBlock{const START_BLOCK=")];
  need(/^\d+$/.test(seed)&&Number(seed)<=Number(find(s,"BasicBlock").indexMax?.replaceAll("_","")),"invalid entry block");
  requireCode(t,"pub struct Body<'tcx>{pub basic_blocks:BasicBlocks<'tcx>,");
  requireCode(t,"impl<'tcx> Index<BasicBlock> for Body<'tcx>{type Output=BasicBlockData<'tcx>;");
  requireCode(t,"pub terminator:Terminator<'tcx>,");
  requireCode(find(s,"Instance").owner.source().tokens,"pub struct Instance<'tcx>{pub def:InstanceKind<'tcx>,pub args:GenericArgs<'tcx>,}");
  inputMethod(ctx,owner,"impl<'tcx> BasicBlockData<'tcx>",
    "fn mono_successors(&self,tcx:TyCtxt<'tcx>,instance:Instance<'tcx>)->Successors<'_>");
  inputMethod(ctx,find(s,"BasicBlocks").owner,"impl<'tcx> BasicBlocks<'tcx>","fn reverse_postorder(&self)->&[BasicBlock]");
  inputMethod(ctx,find(s,"Terminator").owner,"impl<'tcx> Terminator<'tcx>","fn successors(&self)->Successors<'_>");
  const edges=s.find(["Successors"]);
  need(edges?.kind==="type","missing successor cursor");
  same(owner,"Successors",edges);
  requireCode(find(s,"Terminator").owner.source().tokens,"pub type Successors<'a>=impl DoubleEndedIterator<Item=BasicBlock>+'a;");
  for(const f of ["new_empty(domain_size:usize)->DenseBitSet<T>","insert(&mut self,value:T)->bool",
    "remove(&mut self,elem:T)->bool","contains(&self,value:T)->bool","iter(&self)->BitIter<'_,T>"])
    inputMethod(ctx,find(s,"DenseBitSet").owner,"impl<T:Idx> DenseBitSet<T>","fn "+f);
  return ctx.provide(s,"imports",`
import type { SliceView, DoubleCursor } from "@rc2ts/collections";
export { DenseBitSet, Lifo as Stack, Vector as Vec, Some, None, type Optional as Option,
    type NextCursor as Iterator, type SizedCursor as ExactSizeIterator,
    type DoubleCursor as DoubleEndedIterator } from "@rc2ts/collections";
export type usize = number;
export type BasicBlock = number;
export const START_BLOCK = ${seed};
export type TyCtxt<tcx> = tcx;
export interface Instance<tcx> { readonly def: object; readonly args: object }
export type Successors = Pick<DoubleCursor<BasicBlock>, "next" | "next_back"> & Iterable<BasicBlock>;
export interface BasicBlockData<tcx> {
    readonly terminator: { successors(): Successors };
    mono_successors(tcx: TyCtxt<tcx>, instance: Instance<tcx>): Successors;
}
export interface IndexSlice<I, T> { at(index: I): T; len(): usize }
export interface Body<tcx,B extends BasicBlockData<tcx>=BasicBlockData<tcx>,I extends BasicBlock=BasicBlock> {
    readonly basic_blocks: IndexSlice<I,B> & {
        reverse_postorder(): SliceView<I>;
    };
    at(index:I):B;
}
`.trimStart());
}
