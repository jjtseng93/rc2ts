import {definition} from "./expansion-bridge";
import {goalInputs,projection} from "./goal-inputs";
import {signature} from "./lint-handler";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";

// Constraints use the interner's own Ty and GenericArg handles throughout.
// The lifetime of the result is the compiler context's arena lifetime.
export function dropInputs(ctx:RecordIndex,goalName:string,adtName:string){
  const s=ctx.scope;
  const {query,ty,can,build,types,ext,noSolution}=goalInputs(ctx);
  const data=definition(s,"DropckConstraint","struct","rustc_middle::traits::query");
  definition(s,"DropckOutlivesResult","struct",data.id);
  definition(s,"CanonicalDropckOutlivesGoal","type",data.id);
  definition(s,"QueryResponse","struct","rustc_middle::infer::canonical");
  definition(s,"DefId","struct","rustc_span::def_id");
  definition(s,"DUMMY_SP","const","rustc_span::span_encoding");
  const args=definition(s,"GenericArgs","struct","rustc_middle::ty::generic_args");
  const impl=definition(s,"compute_dropck_outlives_inner","fn","rustc_trait_selection::traits::query::dropck_outlives");
  definition(s,"dtorck_constraint_for_ty_inner","fn",impl.id);
  const set=s.find(["FxHashSet"]);
  need(set?.hashSet||set?.owner.id==="rustc_data_structures::fx","drop query set");
  if(!set.hashSet)signature(set.owner,"pub use rustc_hash::{FxBuildHasher,FxHashMap,FxHashSet,FxHasher};");
  need(s.macro(["bug"])?.owner.id==="rustc_span::macros"&&
    s.prelude("Result")&&s.prelude("assert_eq")&&s.prelude("vec"),"drop query prelude");
  signature(data,"pub struct DropckOutlives<'tcx>{pub dropped_ty:Ty<'tcx>,}");
  signature(data,`pub type CanonicalDropckOutlivesGoal<'tcx>=CanonicalQueryInput<'tcx,
    ty::ParamEnvAnd<'tcx,type_op::DropckOutlives<'tcx>>>;`);
  signature(data,"pub struct DropckOutlivesResult<'tcx>{pub kinds:Vec<GenericArg<'tcx>>,pub overflows:Vec<Ty<'tcx>>,}");
  signature(query,`query ${goalName}(goal:CanonicalDropckOutlivesGoal<'tcx>)
    ->Result<&'tcx Canonical<'tcx,canonical::QueryResponse<'tcx,DropckOutlivesResult<'tcx>>>,NoSolution,>{`);
  signature(query,"query "+adtName+"(key:DefId)->&'tcx DropckConstraint<'tcx>{");
  signature(query,"query adt_def(key:DefId)->ty::AdtDef<'tcx>{");
  signature(query,"query type_of(key:DefId)->ty::EarlyBinder<'tcx,Ty<'tcx>>{");
  signature(query,"query def_span(def_id:DefId)->Span{");
  signature(ty,"pub fn non_body_analysis(tcx:TyCtxt<'tcx>,def_id:impl IntoQueryKey<DefId>,)->TypingEnv<'tcx>{");
  signature(ty.child("util"),"pub fn destructor_constraints(self,def:ty::AdtDef<'tcx>)->Vec<ty::GenericArg<'tcx>>{");
  signature(ty.child("adt"),"pub fn is_manually_drop(self)->bool{");
  signature(ty.child("adt"),"pub fn is_phantom_data(self)->bool{");
  signature(ty.child("adt"),"pub fn all_fields(self)->impl Iterator<Item=&'tcx FieldDef>+Clone{");
  signature(args,"pub fn identity_for_item(tcx:TyCtxt<'tcx>,def_id:impl Into<DefId>)->GenericArgs<'tcx>{");
  signature(args,"pub fn type_at(&self,i:usize)->Ty<'tcx>{");
  signature(impl,`pub fn dtorck_constraint_for_ty_inner<'tcx>(
    tcx:TyCtxt<'tcx>,typing_env:ty::TypingEnv<'tcx>,span:Span,depth:usize,ty:Ty<'tcx>,constraints:&mut DropckConstraint<'tcx>,
  ){`);
  signature(impl,`pub fn compute_dropck_outlives_with_errors<'tcx,E>(
    ocx:&ObligationCtxt<'_,'tcx,E>,goal:ParamEnvAnd<'tcx,DropckOutlives<'tcx>>,span:Span,
  )->Result<DropckOutlivesResult<'tcx>,ThinVec<E>>`);
  const empty=projection(data,`pub struct DropckConstraint<'tcx> {
    pub outlives: Vec<ty::GenericArg<'tcx>>,
    pub dtorck_types: Vec<Ty<'tcx>>,
    pub overflows: Vec<Ty<'tcx>>,
}

impl<'tcx> DropckConstraint<'tcx> {
    pub fn empty() -> DropckConstraint<'tcx> {
        DropckConstraint { outlives: vec![], dtorck_types: vec![], overflows: vec![] }
    }
}`,`export interface DropckConstraint<tcx>{
    outlives:Vec<ty.GenericArg<tcx>>;
    dtorck_types:Vec<Ty<tcx>>;
    overflows:Vec<Ty<tcx>>;
}
export const DropckConstraint={
    empty<tcx>():DropckConstraint<tcx>{
        return {outlives:Vec.new(),dtorck_types:Vec.new(),overflows:Vec.new()}
    }
}`);
  const inner=projection(impl,`pub fn compute_dropck_outlives_inner<'tcx>(
    ocx:&ObligationCtxt<'_,'tcx>,
    goal:ParamEnvAnd<'tcx,DropckOutlives<'tcx>>,
    span:Span,
)->Result<DropckOutlivesResult<'tcx>,NoSolution>{
    match compute_dropck_outlives_with_errors(ocx,goal,span){
        Ok(r)=>Ok(r),
        Err(_)=>Err(NoSolution),
    }
}`,`export function compute_dropck_outlives_inner<tcx>(
    ocx:ObligationCtxt<tcx>,
    goal:ParamEnvAnd<tcx,DropckOutlives<tcx>>,
    span:Span,
):Result<DropckOutlivesResult<tcx>,NoSolution>{
    let r=ocx.compute_dropck_outlives_with_errors(ocx,goal,span);
    return r.ok?Ok(r.value):Err(NoSolution)
}`);
  const id=ctx.typeImport(s,["rustc_span","def_id","DefId"],true);
  const constraints=ctx.provide(data,"dropck",`import {OwnedVec as Vec} from "@rc2ts/collections";
import type {ty} from "rustc_middle/ty/@dropck";
import type {Ty} from "${types}";
export interface DropckOutlivesResult<T>{
    readonly kinds:ty.GenericArg<T>[];
    readonly overflows:Ty<T>[];
}
${empty}
`,"rustc_middle/traits/query/@dropck");
  const goal=ctx.provide(data,"dropck.goal",`import type {CanonicalQueryInput} from "${can}";
import type {ParamEnvAnd,Ty} from "${types}";
export {NoSolution} from "${noSolution}";
export interface DropckOutlives<T>{readonly dropped_ty:Ty<T>}
export type CanonicalDropckOutlivesGoal<T>=CanonicalQueryInput<T,ParamEnvAnd<T,DropckOutlives<T>>>;
`,"rustc_trait_selection/traits/query/@dropck");
  const body=ctx.provide(impl,"provider",`import {Ok,Err,type Result} from "@rc2ts/compat";
import type {Span} from "rustc_middle/traits/@cause.inputs";
import type {Canonicalize} from "${ext}";
import type {ParamEnvAnd} from "${types}";
import type {DropckOutlivesResult} from "${constraints}";
import {NoSolution,type DropckOutlives} from "${goal}";
export interface ObligationCtxt<T> extends Canonicalize<T>{
    compute_dropck_outlives_with_errors(cx:ObligationCtxt<T>,key:ParamEnvAnd<T,DropckOutlives<T>>,span:Span):Result<DropckOutlivesResult<T>,readonly object[]>;
}
${inner}
`);
  const context=ctx.provide(ty,"dropck",`import type {TyCtxtInferExt} from "${build}";
import type {Slot} from "${can}";
import type {DefId} from "${id}";
import type {ObligationCtxt} from "${body}";
import type {DropckConstraint} from "${constraints}";
export namespace ty{
    export type GenericArg<T>=Slot<T,"GenericArg">;
    export type Ty<T>=Slot<T,"Ty">;
    export type TypingEnv<T>=Slot<T,"TypingEnv">;
}
export interface AdtDef{
    is_manually_drop():boolean;
    is_phantom_data():boolean;
    all_fields():Iterable<{readonly did:DefId}>;
}
export interface GenericArgs<T>{
    len():number;
    type_at(i:number):ty.Ty<T>;
}
export interface TyCtxt<T> extends TyCtxtInferExt<T,ObligationCtxt<T>>{
    adt_def(id:DefId):AdtDef;
    def_span(id:DefId):bigint;
    type_of(id:DefId):{instantiate_identity():{skip_norm_wip():ty.Ty<T>}};
    destructor_constraints(def:AdtDef):readonly ty.GenericArg<T>[];
    readonly arena:{alloc(result:DropckConstraint<T>):DropckConstraint<T>};
    readonly ty:{readonly TypingEnv:{non_body_analysis(cx:TyCtxt<T>,id:DefId):ty.TypingEnv<T>}};
    readonly GenericArgs:{identity_for_item(cx:TyCtxt<T>,id:DefId):GenericArgs<T>};
    readonly dtorck_constraint_for_ty_inner:(cx:TyCtxt<T>,env:ty.TypingEnv<T>,span:bigint,
        depth:number,fty:ty.Ty<T>,output:DropckConstraint<T>)=>void;
}
`,"rustc_middle/ty/@dropck");
  const providers=ctx.provide(query,"dropck",`import type {TyCtxt} from "${context}";
import type {Result} from "@rc2ts/compat";
import type {DefId} from "${id}";
import type {CanonicalQueryResponse} from "${can}";
import type {CanonicalDropckOutlivesGoal,NoSolution} from "${goal}";
import type {DropckOutlivesResult,DropckConstraint} from "${constraints}";
export interface Providers<T>{
    ${goalName}?:(tcx:TyCtxt<T>,goal:CanonicalDropckOutlivesGoal<T>)=>Result<CanonicalQueryResponse<T,DropckOutlivesResult<T>>,NoSolution>;
    ${adtName}?:(tcx:TyCtxt<T>,id:DefId)=>DropckConstraint<T>;
}
`,"rustc_middle/query/@dropck");
  const input=ctx.provide(s,"inputs",`export {assert_eq,bug,type Result} from "@rc2ts/compat";
export {debug} from "@rc2ts/host";
export {DUMMY_SP} from "rustc_middle/traits/@cause.inputs";
// Compiler Ty and GenericArg are interned. Use object identity for
// these immutable handles, preserving the order of the first occurrence.
export const FxHashSet=Set;
`);
  return {build,can,providers,constraints,context,id,ext,body,goal,input};
}
