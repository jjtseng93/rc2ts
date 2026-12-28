// A caller supplies the inference context. Check every signature used
// through that boundary before exposing its borrowed type to TS.
import {definition} from "./expansion-bridge";
import {signature} from "./lint-handler";
import {obligationCause} from "./obligation-cause";
import {extension} from "./place-extension";
import {queryRegions} from "./query-regions";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";

export function boundsInputs(ctx:RecordIndex,debug:boolean){
  const s=ctx.scope,base="rustc_middle",infer="rustc_infer::infer";
  const cx=definition(s,"InferCtxt","struct",infer);
  definition(s,"InferOk","struct",infer);
  const query=definition(s,"OutlivesBound","enum",base+"::traits::query");
  const item=s.find(["ImpliedOutlivesBounds"]);
  need(item?.kind==="struct"&&item.owner.parent?.()===query&&item.owner.id===query.id+"::type_op"&&
    item.name==="ImpliedOutlivesBounds","implied bounds input");
  const types=definition(s,"Ty","struct",base+"::ty");
  definition(s,"ParamEnv","struct",types.id);
  const traits=definition(s,"ObligationCause","struct",base+"::traits");
  const visit=definition(s,"TypeVisitableExt","trait","rustc_type_ir::visit");
  definition(s,"LocalDefId","struct","rustc_span::def_id");
  extension(s,"extension");
  const tracing=s.macro(["instrument"]);
  need(tracing?.name==="instrument"&&tracing.owner.id==="tracing_attributes"&&!tracing.owner.local&&
    s.macro(["tracing","instrument"])?.owner===tracing.owner,"tracing attribute");
  signature(visit,"fn has_non_region_infer(&self)->bool");
  signature(visit,"fn has_placeholders(&self)->bool");
  signature(cx,"pub struct InferOk<'tcx,T>{pub value:T,pub obligations:PredicateObligations<'tcx>,}");
  signature(cx,"pub type InferResult<'tcx,T>=Result<InferOk<'tcx,T>,TypeError<'tcx>>;");
  signature(cx,"pub fn deeply_resolve_via_unification_table<T>(&self,value:T)->T where T:TypeFoldable<TyCtxt<'tcx>>,");
  signature(types,"pub fn and<T:TypeVisitable<TyCtxt<'tcx>>>(self,value:T)->ParamEnvAnd<'tcx,T>");
  const d=item.owner.inlineSource?.(query)?.items.get(item.name);
  need(d?.vis==="pub"&&d.row.slice(d.start).join("")==="structImpliedOutlivesBounds<'tcx>{pubty:Ty<'tcx>,}","type input field");
  signature(query,"pub type CanonicalImpliedOutlivesBoundsGoal<'tcx>=CanonicalQueryInput<'tcx,ty::ParamEnvAnd<'tcx,type_op::ImpliedOutlivesBounds<'tcx>>>;");
  signature(query,`pub enum OutlivesBound<'tcx>{
    RegionSubRegion(ty::Region<'tcx>,ty::Region<'tcx>),
    RegionSubParam(ty::Region<'tcx>,ty::ParamTy),
    RegionSubAlias(ty::Region<'tcx>,ty::AliasTy<'tcx>),
  }`);
  const queries=types.parent?.()?.child("queries");
  signature(queries,"query def_span(def_id:DefId)->Span");
  signature(queries,`query implied_outlives_bounds(key:(CanonicalImpliedOutlivesBoundsGoal<'tcx>,bool))
    ->Result<&'tcx Canonical<'tcx,canonical::QueryResponse<'tcx,Vec<OutlivesBound<'tcx>>>>,NoSolution,>`);
  const canonical=cx.child("canonical");
  signature(canonical?.child("canonicalizer"),`pub fn canonicalize_query<V>(
    &self,value:ty::ParamEnvAnd<'tcx,V>,query_state:&mut OriginalQueryValues<'tcx>,
  )->CanonicalQueryInput<'tcx,ty::ParamEnvAnd<'tcx,V>>`);
  signature(canonical?.child("query_response"),`pub fn instantiate_nll_query_response_and_region_obligations<R>(
    &self,cause:&ObligationCause<'tcx>,param_env:ty::ParamEnv<'tcx>,original_values:&OriginalQueryValues<'tcx>,
    query_response:&Canonical<'tcx,QueryResponse<'tcx,R>>,output_query_region_constraints:&mut QueryRegionConstraints<'tcx>,
  )->InferResult<'tcx,(R,Certainty)>`);
  const obligations=cx.child("outlives")?.child("obligations");
  signature(obligations,"pub fn register_solver_region_constraint(&self,c:SolverRegionConstraint<'tcx>,vis:ty::VisibleForLeakCheck,)");
  signature(obligations,`pub fn register_outlives_constraint(&self,ty::OutlivesClause(arg,r2):ty::ArgOutlivesClause<'tcx>,
    vis:ty::VisibleForLeakCheck,cause:&ObligationCause<'tcx>,)`);
  signature(obligations,`pub fn register_region_eq_constraint(&self,ty::RegionEqPredicate(r_a,r_b):ty::RegionEqPredicate<'tcx>,
    vis:ty::VisibleForLeakCheck,cause:&ObligationCause<'tcx>,)`);
  const regions=queryRegions(ctx,debug),cause=obligationCause(ctx,traits);
  const typesPath=ctx.relative(regions.owner).replace(/([^/]+)$/,"@$1");
  const input=ctx.inputs(s,`import type { OriginalQueryValues, QueryRegionConstraints } from "${regions.spec}";
import type { Slot, ty as IR } from "${typesPath}";
import type { ObligationCause } from "${cause.spec}";
import type { LocalDefId } from "${ctx.relative(traits,"cause.inputs")}";
export type { LocalDefId };
export namespace ty {
    interface ParamEnv<T> { and(input: ImpliedOutlivesBounds<T>): Slot<T,"ParamEnvAnd"> }
}
export type ParamEnv<T> = ty.ParamEnv<T>;
export type Ty<T> = Slot<T,"Ty"> & { has_non_region_infer():boolean };
export interface ImpliedOutlivesBounds<T> { ty:Ty<T> }
export type OutlivesBound<T> = { has_placeholders():boolean } & (
    | {tag:"RegionSubRegion"; data: [IR.Region<T>,IR.Region<T>]}
    | {tag:"RegionSubParam"; data: [IR.Region<T>,Slot<T,"ParamTy">]}
    | {tag:"RegionSubAlias"; data: [IR.Region<T>,Slot<T,"AliasTy">]}
);
type Result<T,E> = {ok:true;value:T}|{ok:false;error:E};
interface InferOk<T> {
    value: {bounds:OutlivesBound<T>[];certainty:Slot<T,"Certainty">};
    obligations: Slot<T,"PredicateObligation">[];
}
export interface InferCtxt<T> {
    readonly tcx:{
        def_span(id:LocalDefId):bigint;
        implied_outlives_bounds(input:{canonical:Slot<T,"CanonicalInput">;disable_implied_bounds_hack:boolean}):Result<Slot<T,"CanonicalResponse">,Slot<T,"NoSolution">>;
    };
    deeply_resolve_via_unification_table(t:Ty<T>):Ty<T>;
    canonicalize_query(input:Slot<T,"ParamEnvAnd">,state:OriginalQueryValues<T>):Slot<T,"CanonicalInput">;
    instantiate_nll_query_response_and_region_obligations(cause:ObligationCause<T>,param_env:ParamEnv<T>,
        values:OriginalQueryValues<T>,response:Slot<T,"CanonicalResponse">,constraints:QueryRegionConstraints<T>):Result<InferOk<T>,Slot<T,"TypeError">>;
    register_solver_region_constraint(c:Slot<T,"SolverRegionConstraint">,vis:IR.VisibleForLeakCheck):void;
    register_outlives_constraint(predicate:IR.ArgOutlivesClause<T>,vis:IR.VisibleForLeakCheck,cause:ObligationCause<T>):void;
    register_region_eq_constraint(predicate:IR.RegionEqPredicate<T>,vis:IR.VisibleForLeakCheck,cause:ObligationCause<T>):void;
}
`);
  return {input,regions,cause};
}
