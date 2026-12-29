import {definition} from "./expansion-bridge";
import {goalInputs,projection} from "./goal-inputs";
import {signature} from "./lint-handler";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";

export function impliedInputs(ctx:RecordIndex,field:string){
  const s=ctx.scope;
  need(["Result","Vec"].every(n=>s.prelude(n))&&s.primitive("bool"),"canonical goal prelude");
  const base=goalInputs(ctx);
  const {selection,query,can,build,types,ext,noSolution}=base;
  const traits=definition(s,"OutlivesBound","enum","rustc_middle::traits::query");
  const op=s.find(["ImpliedOutlivesBounds"]);
  need(op?.kind==="struct"&&op.name==="ImpliedOutlivesBounds"&&op.owner.id===traits.id+"::type_op"&&
    op.owner.parent?.()===traits,"implied bounds query input");
  definition(s,"CanonicalImpliedOutlivesBoundsGoal","type",traits.id);
  definition(s,"ParamEnvAnd","struct",base.ty.id);
  definition(s,"canonical","mod",base.infer.id);
  definition(s,"canonical::QueryResponse","struct","rustc_middle::infer::canonical");
  const impl=definition(s,"query_compute_implied_outlives_bounds","fn","rustc_trait_selection::traits::implied_outlives_bounds");
  const ty=impl.find(["Unnormalized"]);
  need(ty?.owner.local,"normalization input");
  const raw=ty.owner.find(["ir","Unnormalized"])??ty;
  signature(raw.owner,"pub fn new_wip(value:T)->Unnormalized<I,T>{Unnormalized{value,_tcx:PhantomData}}");
  signature(traits,`pub enum OutlivesBound<'tcx>{
    RegionSubRegion(ty::Region<'tcx>,ty::Region<'tcx>),
    RegionSubParam(ty::Region<'tcx>,ty::ParamTy),
    RegionSubAlias(ty::Region<'tcx>,ty::AliasTy<'tcx>),
  }`);
  signature(traits,"pub struct ImpliedOutlivesBounds<'tcx>{pub ty:Ty<'tcx>,}");
  signature(traits,`pub type CanonicalImpliedOutlivesBoundsGoal<'tcx>=CanonicalQueryInput<'tcx,
    ty::ParamEnvAnd<'tcx,type_op::ImpliedOutlivesBounds<'tcx>>>;`);
  signature(query,`query ${field}(key:(CanonicalImpliedOutlivesBoundsGoal<'tcx>,bool))
    ->Result<&'tcx Canonical<'tcx,canonical::QueryResponse<'tcx,Vec<OutlivesBound<'tcx>>>>,NoSolution,>`);
  signature(selection,`pub fn deeply_normalize<T:TypeFoldable<TyCtxt<'tcx>>>(
    &self,cause:&ObligationCause<'tcx>,param_env:ty::ParamEnv<'tcx>,value:Unnormalized<'tcx,T>,
  )->Result<T,ThinVec<E>>{`);
  signature(base.infer.child("outlives")?.child("obligations"),
    "pub fn clone_registered_type_outlives_constraints(&self)->Vec<TypeOutlivesConstraint<'tcx>>{");
  signature(impl,`pub fn compute_implied_outlives_bounds_inner<'tcx>(
    ocx:&ObligationCtxt<'_,'tcx>,param_env:ty::ParamEnv<'tcx>,ty:Ty<'tcx>,normalized_ty:Ty<'tcx>,span:Span,
  )->Result<Vec<OutlivesBound<'tcx>>,NoSolution>{`);
  signature(impl,`pub fn consider_implied_bounds_hack_for_ty<'tcx>(
    ocx:&ObligationCtxt<'_,'tcx>,ty:Ty<'tcx>,
    type_outlives_constraints:impl FnOnce()->Vec<TypeOutlivesConstraint<'tcx>>,
  )->Vec<OutlivesBound<'tcx>>{`);
  const compute=projection(impl,`pub fn query_compute_implied_outlives_bounds<'tcx>(
    ocx: &ObligationCtxt<'_, 'tcx>,
    param_env: ty::ParamEnv<'tcx>,
    ty: Ty<'tcx>,
    disable_implied_bounds_hack: bool,
) -> Result<Vec<OutlivesBound<'tcx>>, NoSolution> {
    let normalized_ty = ocx
        .deeply_normalize(&ObligationCause::dummy(), param_env, Unnormalized::new_wip(ty))
        .map_err(|_| NoSolution)?;
    let mut outlives_bounds =
        compute_implied_outlives_bounds_inner(ocx, param_env, ty, normalized_ty, DUMMY_SP)?;
    if !disable_implied_bounds_hack {
        outlives_bounds.extend(consider_implied_bounds_hack_for_ty(ocx, ty, || {
            ocx.infcx.clone_registered_type_outlives_constraints()
        }));
    }
    Ok(outlives_bounds)
}`,`export function query_compute_implied_outlives_bounds<tcx>(
    ocx:ObligationCtxt<tcx>,
    param_env:ty.ParamEnv<tcx>,
    ty:Ty<tcx>,
    disable_implied_bounds_hack:bool,
):Result<Vec<OutlivesBound<tcx>>,NoSolution>{
    let normalized_ty=ocx.deeply_normalize(ObligationCause.dummy<tcx>(),param_env,ocx.Unnormalized.new_wip(ty));
    if(!normalized_ty.ok)return Err(NoSolution);
    let outlives_bounds=ocx.compute_implied_outlives_bounds_inner(ocx,param_env,ty,normalized_ty.value,DUMMY_SP);
    if(!outlives_bounds.ok)return outlives_bounds;
    if(!disable_implied_bounds_hack){
        for(let item of ocx.consider_implied_bounds_hack_for_ty(ocx,ty,()=>{
            return ocx.infcx.clone_registered_type_outlives_constraints()
        }))outlives_bounds.value.push(item);
    }
    return Ok(outlives_bounds.value)
}`);

  const bounds=ctx.provide(traits,"bounds",`import type {Slot} from "${can}";
export type OutlivesBound<T>={has_placeholders():boolean}&(
    |{tag:"RegionSubRegion";data:[Slot<T,"Region">,Slot<T,"Region">]}
    |{tag:"RegionSubParam";data:[Slot<T,"Region">,Slot<T,"ParamTy">]}
    |{tag:"RegionSubAlias";data:[Slot<T,"Region">,Slot<T,"AliasTy">]}
);
`,"rustc_infer/traits/query/@query");
  const item=ctx.provide(traits,"bounds.op",`import type {Ty} from "${types}";
export interface ImpliedOutlivesBounds<T>{readonly ty:Ty<T>}
`,"rustc_infer/traits/query/type_op/@query");
  const goal=ctx.provide(traits,"bounds.goal",`import type {CanonicalQueryInput} from "${can}";
import type {ParamEnvAnd} from "${types}";
import type {ImpliedOutlivesBounds} from "${item}";
export {NoSolution} from "${noSolution}";
export type CanonicalImpliedOutlivesBoundsGoal<T>=CanonicalQueryInput<T,ParamEnvAnd<T,ImpliedOutlivesBounds<T>>>;
`,"rustc_trait_selection/traits/query/@bounds");
  const body=ctx.provide(impl,"query",`import {Ok,Err,type Result,type bool,type Vec} from "@rc2ts/compat";
import type {Slot} from "${can}";
import type {Canonicalize} from "${ext}";
import type {OutlivesBound} from "${bounds}";
import type {Ty,ty} from "${types}";
import {NoSolution} from "${noSolution}";
import {DUMMY_SP,type Span} from "rustc_middle/traits/@cause.inputs";
import {ObligationCause} from "${base.cause.spec}";
export interface ObligationCtxt<T> extends Canonicalize<T>{
    readonly Unnormalized:{new_wip:(ty:Ty<T>)=>{readonly value:Ty<T>}};
    deeply_normalize(cause:ObligationCause<T>,env:ty.ParamEnv<T>,input:{readonly value:Ty<T>}):Result<Ty<T>,readonly object[]>;
    compute_implied_outlives_bounds_inner(cx:ObligationCtxt<T>,env:ty.ParamEnv<T>,ty:Ty<T>,normalized:Ty<T>,span:Span):Result<OutlivesBound<T>[],NoSolution>;
    consider_implied_bounds_hack_for_ty(cx:ObligationCtxt<T>,ty:Ty<T>,constraints:()=>Slot<T,"TypeOutlivesConstraint">[]):OutlivesBound<T>[];
}
${compute}
`);
  const context=ctx.provide(base.ty,"bounds",`import type {TyCtxtInferExt} from "${build}";
import type {ObligationCtxt} from "${body}";
export type {ParamEnvAnd} from "${types}";
export interface TyCtxt<T> extends TyCtxtInferExt<T,ObligationCtxt<T>>{}
`,"rustc_middle/ty/@bounds");
  const providers=ctx.provide(query,"bounds",`import type {TyCtxt} from "${context}";
import type {Result} from "@rc2ts/compat";
import type {CanonicalQueryResponse} from "${can}";
import type {CanonicalImpliedOutlivesBoundsGoal,NoSolution} from "${goal}";
import type {OutlivesBound} from "${bounds}";
export interface Key<G,B extends boolean>{canonical:G;disable_implied_bounds_hack:B}
export interface Providers<T>{
    ${field}?:(tcx:TyCtxt<T>,key:Key<CanonicalImpliedOutlivesBoundsGoal<T>,boolean>)=>Result<CanonicalQueryResponse<T,OutlivesBound<T>[]>,NoSolution>;
}
`,"rustc_middle/query/@bounds");
  return {build,can,bounds,item,providers,context,ext,body,goal};
}
