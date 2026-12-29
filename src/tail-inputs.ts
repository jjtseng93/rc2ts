import {find,inputMethod,same} from "./query-contract";
import {signature} from "./lint-handler";
import {publishPassGraph} from "./patch-env";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import type {Directives} from "./use";
import {enumChoices} from "./walk-types";

// Share the real dataflow walk. The additional methods below describe the
// backing BasicBlocks, Place and IndexVec supplied to the transformation.
// Only Copy/Move overlap as mutable tags: they have the same Place payload.
export function tailInputs(ctx:RecordIndex,d:Directives){
  const s=ctx.scope,root=s.parent?.();
  const names=new Set(["std::ops::ControlFlow","rustc_index::bit_set::DenseBitSet","rustc_middle::mir",
    "rustc_middle::ty::TyCtxt","rustc_mir_dataflow::impls::borrowed_locals","crate::PassPolicy"]);
  for(const u of d.uses){
    const path=u.path.join("::");
    need(!u.vis&&!u.extern&&u.glob===(path==="rustc_middle::mir")&&names.delete(path)&&
      (u.glob||u.local===u.path.at(-1)),"tail use "+path);
  }
  need(root&&!names.size&&!d.modules.length&&s.prelude("matches")&&s.prelude("debug_assert_eq"),"missing tail imports");
  const pass=find(s,"crate::MirPass").owner,session=find(pass,"Session").owner;
  need(pass.parent?.()===root,"pass manager");
  same(root,"PassPolicy",find(s,"PassPolicy"));
  signature(pass,"fn run_pass(&self,tcx:TyCtxt<'tcx>,body:&mut Body<'tcx>);");
  signature(pass,"fn policy(&self,ctx:&PassCtx<'_>)->PassPolicy;");
  signature(pass,"pub(super) fn mir_opt_level(&self)->usize");
  const options=session.parent?.()?.child("options");
  signature(options,"unstable_opts:UnstableOptions[SUBSTRUCT]");
  signature(options,"mir_move_elimination:bool=(false,parse_bool,[TRACKED],");
  const set=find(s,"DenseBitSet").owner,mir=find(s,"Body").owner,op=mir.child("statement"),blocks=mir.child("basic_blocks");
  need(mir.id==="rustc_middle::mir"&&op&&blocks,"MIR inputs");
  const borrowed=find(s,"borrowed_locals"),b=borrowed.owner;
  need(borrowed.kind==="fn"&&b.id.startsWith("rustc_mir_dataflow::"),"borrowed locals "+borrowed.kind+" "+b.id);
  signature(b,"pub fn borrowed_locals(body:&Body<'_>)->DenseBitSet<Local>");
  for(const k of ["Body","Local","Rvalue","StatementKind","TerminatorKind","DenseBitSet"])same(b,k,find(s,k));
  same(mir,"TyCtxt",find(s,"TyCtxt"));
  signature(set,"pub fn new_empty(domain_size:usize)->DenseBitSet<T>");
  signature(set,"pub fn insert(&mut self,value:T)->bool");
  signature(set,"pub fn contains(&self,value:T)->bool");
  signature(mir,"const RETURN_PLACE=0;");
  signature(blocks,"pub fn predecessors(&self)->&Predecessors");
  signature(blocks,"pub type Predecessors=IndexVec<BasicBlock,SmallVec<[BasicBlock;4]>>;");
  signature(blocks,"pub fn as_mut_preserves_cfg(&mut self)->&mut IndexVec<BasicBlock,BasicBlockData<'tcx>>");
  inputMethod(ctx,op,"impl<'tcx> Place<'tcx>","fn is_indirect_first_projection(&self)->bool");
  inputMethod(ctx,op,"impl<'tcx> Place<'tcx>","fn as_ref(&self)->PlaceRef<'tcx>");
  inputMethod(ctx,op,"impl<'tcx> PlaceRef<'tcx>","fn accessed_locals(self)->impl Iterator<Item=Local>");
  const choices=enumChoices(find(s,"Operand"));
  need([...choices.keys()].join()==="Copy,Move,Constant,RuntimeChecks","operand variants");
  for(const key of ["Copy","Move"])need(choices.get(key)?.tuple?.flat().join("")==="Place<'tcx>","place payload");
  publishPassGraph(ctx,root);
  const provider=ctx.link(b),base=ctx.relative(root,"api",true);
  const imports=b.id.replaceAll("::","/")+"/@imports";
  const api=b.id.replaceAll("::","/")+"/@api";
  ctx.provide(s,"api",`import * as dataflow from "${imports}";
import type {BasicBlock} from "${api}";
import type * as syntax from "rustc_middle/mir/syntax/@places.StatementKind.Rvalue.BorrowKind";
import type {Local} from "${imports}";
export const Rvalue=dataflow.Rvalue;
export {StatementKind,TerminatorKind} from "${imports}";
export type {BasicBlock,Local};
export {ControlFlow,DenseBitSet,debug_assert_eq} from "@rc2ts/collections";
export type {TyCtxt} from "./@${pass.id.split("::").at(-1)}";
export const RETURN_PLACE=0 as Local;
export type Place<L>=syntax.Place<L>&{
    is_indirect_first_projection():boolean;
    as_ref():{accessed_locals():Iterable<Local>};
};
export const Operand={Copy:"Copy",Move:"Move",Constant:"Constant",RuntimeChecks:"RuntimeChecks"} as const;
export type Operand<L>=
    | {tag:"Copy"|"Move";data:Place<L>}
    | Extract<syntax.Operand<L>,{tag:"Constant"|"RuntimeChecks"}>;
type Aggregate<L>=Extract<syntax.Rvalue<L>,{tag:"Aggregate"}>["Aggregate"];
type Use<L>=Extract<syntax.Rvalue<L>,{tag:"Use"}>["Use"];
export type Rvalue<L>=
    | {tag:"Use";Use:[Operand<L>,Use<L>[1]]}
    | {tag:"Aggregate";Aggregate:[Aggregate<L>[0],Aggregate<L>[1]&readonly Operand<L>[]]}
    | Exclude<syntax.Rvalue<L>,{tag:"Use"|"Aggregate"}>;
type StatementKind<L>=
    | {tag:"Assign";Assign:{first:Place<L>;second:Rvalue<L>}}
    | Extract<syntax.StatementKind<L>,{tag:"SetDiscriminant"}>&{place:Place<L>}
    | Exclude<syntax.StatementKind<L>,{tag:"Assign"|"SetDiscriminant"}>;
export type Statement<L>={kind:StatementKind<L>}&dataflow.Statement<L>;
export type Block<L>={statements:readonly Statement<L>[];terminator:dataflow.Terminator<L>};
interface Predecessors{
    clone():{at(b:BasicBlock):readonly BasicBlock[]};
    at(b:BasicBlock):readonly BasicBlock[];
}
export type Body<L>={
    basic_blocks:{
        iter_enumerated():Iterable<{v0:BasicBlock,v1:Block<L>}>;
        as_mut_preserves_cfg():{at(b:BasicBlock):Block<L>};
        predecessors():Predecessors;
        at(b:BasicBlock):Block<L>;
    };
}&dataflow.Body<L>;
export function option(opts:object,key:"mir_move_elimination"){
    if(!("mir_move_elimination" in opts))throw TypeError(key);
    const value=opts[key];
    if(typeof value!=="boolean")throw TypeError(key);
    return value;
}
`);
  return {api:ctx.relative(s,"api"),base,provider};
}
