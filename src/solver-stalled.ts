import {definition} from "./expansion-bridge";
import {signature,variantTags} from "./lint-handler";
import {ambiguous} from "./projection-clause";
import type {RecordIndex,RecordScope} from "./record-index";
import {checkSimilarity} from "./similarity";
import {rerun} from "./solver-rerun";
import {need} from "./traversal-model";

function outcomes(ctx:RecordIndex,s:RecordScope){
  const condition="pub enum RerunCondition{Never,AnyOpaqueHasInferAsHidden,InPostAnalysis,InPostAnalysisOrAnyOpaqueHasInferAsHidden,Always,}";
  const info="pub enum SucceededInErased{Yes{accessed_opaques:AccessedOpaques,},No,}";
  const opaque="pub enum GoalStalledOnOpaques{No,Yes{num_opaques_in_storage:usize,previously_succeeded_in_erased:SucceededInErased,},}";
  const fast="pub enum ComputeGoalFastPathOutcome{NoFastPath,TriviallyHolds,TriviallyStalled{stalled_on:GoalStalledOn},}";
  for(const pattern of [condition,info,opaque,fast])signature(s,pattern);
  signature(s,"pub reason:Option<RerunReason>,pub rerun:RerunCondition,");
  signature(s,`pub struct GoalStalledOn{
    pub stalled_vars:ThinVec<TyOrConstInferVar>,pub sub_roots:ThinVec<TyVid>,
    pub stalled_maybe_info:MaybeInfo,pub opaques:GoalStalledOnOpaques,
  }`);
  signature(s,"pub enum TyOrConstInferVar{Ty(TyVid),TyInt(IntVid),TyFloat(FloatVid),Const(ConstVid),}");
  for(const name of ["TyVid","IntVid","FloatVid","ConstVid"])need(s.find([name])?.indexType,"vid index");
  need(s.find(["ThinVec"])?.owner.registry==="thin-vec-0.2.21","stalled vectors");
  const rust=["RerunCondition","RerunReason","AccessedOpaques","SucceededInErased","GoalStalledOnOpaques","ComputeGoalFastPathOutcome"]
    .map(name=>s.source().items.get(name)!.row.join(" ")).join("\n");
  const ts=`import type { Option } from "@rc2ts/snapshot";
${variantTags(s,"RerunCondition")}
${variantTags(s,"RerunReason")}
export interface AccessedOpaques { reason: Option<RerunReason>; rerun: RerunCondition }
${variantTags(s,"SucceededInErased")}
${variantTags(s,"GoalStalledOnOpaques")}
${variantTags(s,"ComputeGoalFastPathOutcome")}
`;
  checkSimilarity(s.id+"::stalled",rust,ts);
  return ctx.provide(s,"stalled",ts);
}

export function stalledInputs(ctx:RecordIndex){
  const s=ctx.scope,ir="rustc_type_ir",solve=ir+"::solve",next="rustc_next_trait_solver";
  const owner=definition(s,"Goal","struct",solve);
  signature(owner,"pub struct Goal<I:Interner,P>{pub param_env:I::ParamEnv,pub predicate:P,}");
  for(const key of ["MaybeInfo","GoalStalledOn"])definition(s,key,"struct",solve);
  for(const key of ["Certainty","ComputeGoalFastPathOutcome","GoalStalledOnOpaques","SucceededInErased"])definition(s,key,"enum",solve);
  const e=definition(s,"RerunDecision","enum",next+"::solve::eval_ctxt");
  definition(s,"should_rerun_after_erased_canonicalization","fn",e.id);
  const result=definition(s,"GoalEvaluation","struct",next+"::solve");
  definition(s,"HasChanged","enum",result.id);
  signature(result,"pub enum HasChanged{Yes,No,}");
  signature(result,`pub struct GoalEvaluation<I:Interner>{
    pub goal:Goal<I,I::Predicate>,pub certainty:Certainty,pub has_changed:HasChanged,pub stalled_on:Option<GoalStalledOn>,
  }`);
  const delegate=definition(s,"SolverDelegate","trait",next+"::delegate");
  definition(s,"Interner","trait",ir+"::interner");
  signature(delegate,"pub trait SolverDelegate:Deref<Target=Self::Infcx>+Sized{type Infcx:InferCtxtLike<Interner=Self::Interner>;type Interner:Interner;");
  signature(delegate,`fn compute_goal_fast_path(&self,goal:Goal<Self::Interner,<Self::Interner as Interner>::Predicate>,
    span:<Self::Interner as Interner>::Span,)->ComputeGoalFastPathOutcome;`);
  const infer=definition(s,"InferCtxtLike","trait",ir+"::infer_ctxt");
  const opaque=definition(s,"rustc_type_ir::inherent::OpaqueTypeStorageEntries","trait",ir+"::inherent");
  signature(opaque,"fn needs_reevaluation(self,canonicalized:usize)->bool;");
  for(const method of [
    "fn disable_trait_solver_fast_paths(&self)->bool;","fn typing_mode_raw(&self)->TypingMode<Self::Interner>;",
    "fn is_sub_unification_table_root_var(&self,var:ty::TyVid)->bool;",
    "fn ty_or_const_infer_var_changed(&self,var:TyOrConstInferVar)->bool;",
    "type OpaqueTypeStorageEntries:OpaqueTypeStorageEntries;",
    "fn opaque_types_storage_num_entries(&self)->Self::OpaqueTypeStorageEntries;",
    "fn clone_opaque_types_lookup_table(&self,)->Vec<(ty::OpaqueTypeKey<Self::Interner>,<Self::Interner as Interner>::Ty)>;"
  ])signature(infer,method);
  const key=definition(s,"rustc_type_ir::OpaqueTypeKey","struct",ir+"::opaque_ty");
  signature(key,"pub struct OpaqueTypeKey<I:Interner>{pub def_id:I::LocalOpaqueTyId,pub args:I::GenericArgs,}");
  const certainty=ambiguous(ctx,owner).spec,stalled=outcomes(ctx,owner);
  const path=ctx.relative(opaque).replace(/[^/]+$/,x=>"@"+x);
  const input=ctx.inputs(s,`import type { Ty } from "${path}";
import type { ThinVec } from "@rc2ts/snapshot";
import type { ComputeGoalFastPathOutcome as Outcome, GoalStalledOnOpaques as Opaque, SucceededInErased as Previous, AccessedOpaques } from "${stalled}";
import type { MaybeInfo } from "${certainty}";
export interface Interner {
    readonly Ty: Ty;
    readonly Span: unknown;
    readonly ParamEnv: unknown;
    readonly Predicate: unknown;
    readonly LocalDefIds: unknown;
    readonly LocalOpaqueTyId: unknown;
    readonly GenericArgs: unknown;
}
export interface OpaqueTypeKey<I extends Interner> { def_id:I["LocalOpaqueTyId"]; args:I["GenericArgs"] }
export interface Goal<I extends Interner,P>{param_env:I["ParamEnv"];predicate:P}
export type TypingMode<I extends Interner>=
    | {tag:"Coherence"|"Reflection"|"PostAnalysis"|"Codegen"}
    | {tag:"Typeck";defining_opaque_types_and_generators:I["LocalDefIds"]}
    | {tag:"PostTypeckThroughBorrowck";defining_opaque_types:I["LocalDefIds"]}
    | {tag:"PostBorrowck";defined_opaque_types:I["LocalDefIds"]}
    | {tag:"ErasedNotCoherence";data:null};
export type TyOrConstInferVar={ tag:"Ty"|"TyInt"|"TyFloat"|"Const"; data:number };
export type SucceededInErased={tag:Previous.No}|{tag:Previous.Yes;accessed_opaques:AccessedOpaques};
export type GoalStalledOnOpaques={tag:Opaque.No}|{
    tag:Opaque.Yes;num_opaques_in_storage:number;previously_succeeded_in_erased:SucceededInErased;
};
export interface GoalStalledOn{
    stalled_vars:Pick<ThinVec<TyOrConstInferVar>,"iter">;
    sub_roots:Pick<ThinVec<number>,"iter">;
    stalled_maybe_info:MaybeInfo;
    opaques:GoalStalledOnOpaques;
}
export type ComputeGoalFastPathOutcome={tag:Outcome.NoFastPath|Outcome.TriviallyHolds}|{tag:Outcome.TriviallyStalled;stalled_on:GoalStalledOn};
export interface GoalEvaluation<I extends Interner>{
    goal:Goal<I,I["Predicate"]>;
    certainty:{tag:"Yes"}|{tag:"Maybe";data:MaybeInfo};
    has_changed:"Yes"|"No";
    stalled_on:GoalStalledOn|null;
}
export interface InferCtxtLike<I extends Interner>{
    disable_trait_solver_fast_paths():boolean;
    ty_or_const_infer_var_changed(value:TyOrConstInferVar):boolean;
    is_sub_unification_table_root_var(vid:number):boolean;
    opaque_types_storage_num_entries():{needs_reevaluation(canonicalized:number):boolean};
    typing_mode_raw():TypingMode<I>;
    clone_opaque_types_lookup_table():[OpaqueTypeKey<I>,I["Ty"]][];
}
export interface SolverDelegate<I extends Interner>{
    deref():InferCtxtLike<I>;
    compute_goal_fast_path(goal:Goal<I,I["Predicate"]>,span:I["Span"]):ComputeGoalFastPathOutcome;
}
`);
  const decision=rerun(ctx,e,owner,input,stalled);
  return {certainty,stalled,input,decision};
}
