// The signatures belong to the command's actual providers. A query is
// registered by assigning a function, never by evaluating it eagerly.
import {definition} from "./expansion-bridge";
import {signature} from "./lint-handler";
import {obligationCause} from "./obligation-cause";
import type {RecordIndex,RecordScope} from "./record-index";
import {canonicalBuild} from "./selection-inputs";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";
import {unitWrapper} from "./variant-conditions";

export function projection(s:RecordScope,rs:string,ts:string){
  signature(s,rs);
  checkSimilarity(s.id+"::query",rs,ts);
  return ts;
}

// The callers import these through several public reexports. Use the
// definition for verification and keep the import path at the use site.
export function goalInputs(ctx:RecordIndex){
  const s=ctx.scope;
  const infer=definition(s,"TyCtxtInferExt","trait","rustc_infer::infer");
  const engine=definition(s,"InferCtxtBuilderExt","trait","rustc_trait_selection::infer");
  const traits=definition(s,"rustc_middle::traits::ObligationCause","struct","rustc_middle::traits");
  const selection=definition(s,"rustc_trait_selection::traits::ObligationCtxt","struct","rustc_trait_selection::traits::engine");
  const canonical=definition(s,"Canonical","type","rustc_middle::infer::canonical");
  const query=definition(s,"Providers","struct","rustc_middle::queries");
  const ty=definition(s,"TyCtxt","struct","rustc_middle::ty::context").parent?.();
  const value=s.find(["NoSolution"]);
  need(value?.owner.id==="rustc_type_ir::solve"&&ty?.id==="rustc_middle::ty","solver and type context");
  const wrapper=value.owner.find(["NoSolutionOrRerunNonErased"]);
  need(wrapper,"solver rerun marker");
  const noSolution=unitWrapper(ctx,value,wrapper,value.name);
  const cause=obligationCause(ctx,traits);

  signature(infer,"fn infer_ctxt(self)->InferCtxtBuilder<'tcx>{");
  signature(selection,"pub fn new(infcx:&'a InferCtxt<'tcx>)->Self{");
  signature(selection,`pub fn make_canonicalized_query_response<T>(&self,inference_vars:CanonicalVarValues<'tcx>,answer:T,)
    ->Result<CanonicalQueryResponse<'tcx,T>,NoSolution>`);
  signature(canonical,"pub type CanonicalQueryInput<'tcx,V>=ir::CanonicalQueryInput<TyCtxt<'tcx>,V>;");
  signature(canonical,"pub type Canonical<'tcx,V>=ir::Canonical<TyCtxt<'tcx>,V>;");
  signature(canonical,"pub type CanonicalQueryResponse<'tcx,T>=&'tcx Canonical<'tcx,QueryResponse<'tcx,T>>;");
  signature(canonical,`pub struct QueryResponse<'tcx,R>{
    pub var_values:GenericArgs<'tcx>,pub region_constraints:QueryRegionConstraints<'tcx>,
    pub certainty:Certainty,pub opaque_types:Vec<(ty::OpaqueTypeKey<'tcx>,Ty<'tcx>)>,pub value:R,
  }`);
  const builder=canonicalBuild(infer,projection);
  const enter=projection(engine,`fn enter_canonical_trait_query<K, R>(
        self,
        canonical_key: &CanonicalQueryInput<'tcx, K>,
        operation: impl FnOnce(&ObligationCtxt<'_, 'tcx>, K) -> Result<R, NoSolution>,
    ) -> Result<CanonicalQueryResponse<'tcx, R>, NoSolution>
    where
        K: TypeFoldable<TyCtxt<'tcx>>,
        R: Debug + TypeFoldable<TyCtxt<'tcx>>,
        Canonical<'tcx, QueryResponse<'tcx, R>>: ArenaAllocatable<'tcx>,
    {
        let (infcx, key, var_values) = self.build_with_canonical(DUMMY_SP, canonical_key);
        let ocx = ObligationCtxt::new(&infcx);
        let value = operation(&ocx, key)?;
        ocx.make_canonicalized_query_response(var_values, value)
    }`,`    enter_canonical_trait_query<K,R>(
        canonical_key:CanonicalQueryInput<tcx,K>,
        operation:FnOnce<ObligationCtxt,K,Result<R,NoSolution>>,
    ):Result<CanonicalQueryResponse<tcx,R>,NoSolution>{
        let {infcx,value:key,args:var_values}=this.build_with_canonical(DUMMY_SP,canonical_key);
        let ocx=this.ObligationCtxt.new(infcx);
        let value=operation(ocx,key);if(!value.ok)return value;
        return ocx.make_canonicalized_query_response(var_values,value.value)
    }`);
  const can=ctx.provide(canonical,"goals",`
export type Slot<T,N extends string>=T extends Record<N,infer V>?V:never;
export type Handle<T>=object & {readonly interner?:T};
export interface Canonical<T,V>{
    readonly value:V;
    readonly max_universe:number;
    readonly var_kinds:readonly Handle<T>[];
}
export interface CanonicalQueryInput<T,V>{
    readonly canonical:Canonical<T,V>;
    readonly typing_mode:readonly [Handle<T>];
}
export interface CanonicalVarValues<T>{readonly var_values:readonly Handle<T>[]}
export interface QueryResponse<T,V>{
    readonly var_values:Slot<T,"GenericArgs">;
    readonly region_constraints:Slot<T,"QueryRegionConstraints">;
    readonly certainty:Slot<T,"Certainty">;
    readonly opaque_types:readonly (readonly [Slot<T,"OpaqueTypeKey">,Slot<T,"Ty">])[];
    readonly value:V;
}
type Response<T,V>=QueryResponse<T,V>;
export namespace canonical{export type QueryResponse<T,V>=Response<T,V>}
export type CanonicalQueryResponse<T,V>=Canonical<T,QueryResponse<T,V>>;
`,"rustc_infer/infer/canonical/@query");
  const build=ctx.provide(infer,"goals",`import type {CanonicalQueryInput,Canonical,CanonicalVarValues,Slot,Handle} from "${can}";
import type {Span} from "rustc_middle/traits/@cause.inputs";
import type {Canonicalize,InferCtxtBuilderExt} from "rustc_trait_selection/infer/@query";
export interface InferCtxt<T>{
    instantiate_canonical<K>(span:Span,key:Canonical<T,K>):{value:K;args:CanonicalVarValues<T>};
    clone_registered_type_outlives_constraints():Slot<T,"TypeOutlivesConstraint">[];
}
export interface TyCtxtInferExt<T,O extends Canonicalize<T>>{infer_ctxt():InferCtxtBuilderExt<T,O>}
export abstract class InferCtxtBuilder<tcx>{
    abstract build(mode:Handle<tcx>):InferCtxt<tcx>;
${builder}
}
`,"rustc_infer/infer/@query");
  const types=ctx.provide(ty,"goals",`import type {Slot} from "${can}";
export type Ty<T>=Slot<T,"Ty">;
export namespace ty{export type ParamEnv<T>=Slot<T,"ParamEnv">}
export interface ParamEnvAnd<T,V>{readonly param_env:ty.ParamEnv<T>;readonly value:V}
`,"rustc_middle/ty/@env");
  const ext=ctx.provide(engine,"goals",`import {InferCtxtBuilder,type InferCtxt} from "${build}";
import type {CanonicalQueryInput,CanonicalQueryResponse,CanonicalVarValues} from "${can}";
import {DUMMY_SP} from "rustc_middle/traits/@cause.inputs";
import type {Result} from "@rc2ts/compat";
import type {NoSolution} from "${noSolution}";

type FnOnce<C,K,R>=(cx:C,key:K)=>R;
export interface Canonicalize<T>{
    readonly infcx:InferCtxt<T>;
    make_canonicalized_query_response<R>(vars:CanonicalVarValues<T>,answer:R):Result<CanonicalQueryResponse<T,R>,NoSolution>;
}
export abstract class InferCtxtBuilderExt<tcx,ObligationCtxt extends Canonicalize<tcx>> extends InferCtxtBuilder<tcx>{
    abstract readonly ObligationCtxt:{new:(infcx:InferCtxt<tcx>)=>ObligationCtxt};
${enter}
}
`,"rustc_trait_selection/infer/@query");
  return {query,ty,can,build,types,ext,selection,infer,cause,noSolution,traits};
}
