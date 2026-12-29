import {definition} from "./expansion-bridge";
import {goalInputs} from "./goal-inputs";
import {obligationConstructor} from "./inherent-cast";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";

export function aliasInputs(ctx:RecordIndex,fields:Row){
  const s=ctx.scope;
  const {query,ty,can,build,ext,selection,traits,infer,noSolution,cause}=goalInputs(ctx);
  definition(s,"QueryResponse","struct","rustc_middle::infer::canonical");
  definition(s,"ParamEnvAnd","struct",ty.id);
  definition(s,"ty::Term","struct",ty.id);
  const predicate=definition(s,"ty::AliasTerm","type",ty.id+"::predicate");
  const data=definition(s,"CanonicalAliasGoal","type",traits.id+"::query");
  definition(s,"NormalizationResult","struct",data.id);
  const obligations=definition(s,"PredicateObligations","type","rustc_infer::traits");
  const obligation=s.find(["traits","Obligation"]);
  need(obligation?.owner===obligations&&obligation.name==="Obligation"&&obligation.kind==="struct","predicate obligation");
  const upcast=definition(obligations,"Upcast","trait","rustc_type_ir::upcast");
  signature(upcast,"impl<I,T,U> Upcast<I,U> for T where U:UpcastFrom<I,T>,{fn upcast(self,interner:I)->U{U::upcast_from(self,interner)}}");
  const cast=ctx.link(upcast);
  const {ctor}=obligationConstructor(ctx,obligation,"with_depth",cast);
  const errors=definition(s,"ScrubbedTraitError","enum",obligations.id+"::engine");
  const select=definition(s,"SelectionContext","struct","rustc_trait_selection::traits::select");
  const reporting=definition(s,"InferCtxtErrorExt","trait","rustc_trait_selection::error_reporting");
  definition(s,"ObligationCause","struct",traits.id);
  const solver=definition(s,"traits::normalize_projection_term","fn","rustc_trait_selection::traits::project");
  definition(s,"traits::normalize_inherent_projection","fn",solver.id);
  definition(s,"traits::project::const_of_item_or_delayed_bug","fn",solver.id);
  for(const name of ["Ok","Err","Result","Option","Some","debug_assert"])need(s.prelude(name),"alias prelude "+name);
  signature(data,"pub type CanonicalAliasGoal<'tcx>=CanonicalQueryInput<'tcx,ty::ParamEnvAnd<'tcx,ty::AliasTerm<'tcx>>>;");
  signature(data,"pub struct NormalizationResult<'tcx>{pub normalized_term:ty::Term<'tcx>,}");
  signature(ty,"pub fn as_const(&self)->Option<Const<'tcx>>{");
  signature(predicate,"pub type AliasTerm<'tcx>=ir::AliasTerm<TyCtxt<'tcx>>;");
  const ir=predicate.find(["ir","AliasTermKind"]);
  need(ir?.owner.local&&ir.owner.id==="rustc_type_ir::term_kind","IR alias variants");
  signature(ir.owner,"pub fn expect_ct(self)->ty::AliasConst<I>{");
  signature(ir.owner,"pub fn expect_free_def_id(self)->I::FreeTermAliasId{");
  signature(ir.owner,"pub fn is_type(self)->bool{");
  const ct=ir.owner.find(["ty","AliasConst"]);
  need(ct?.owner.local,"constant alias");
  signature(ir.owner.parent?.()?.child("const_kind"),"pub fn type_of(self,interner:I)->ty::Unnormalized<I,I::Ty>{");
  const kind=predicate.find(["ir","ClauseKind"]);
  need(kind?.kind==="enum","clause type");
  signature(kind.owner,"ConstArgHasType(Const<I>,I::Ty),");
  signature(obligations,"pub type PredicateObligation<'tcx>=Obligation<'tcx,ty::Predicate<'tcx>>;");
  signature(obligations,"pub type PredicateObligations<'tcx>=ThinVec<PredicateObligation<'tcx>>;");
  signature(errors,"pub enum ScrubbedTraitError<'tcx>{TrueError,Ambiguity,Cycle(PredicateObligations<'tcx>),}");
  signature(errors,"pub fn as_slice(&self)->&[E]{");
  signature(errors,"pub fn no_errors(&self)->bool{");
  signature(infer,"pub fn next_trait_solver(&self)->bool{");
  signature(reporting,"fn err_ctxt(&self)->TypeErrCtxt<'_,'tcx>{");
  signature(reporting.child("traits")?.child("overflow"),"pub fn report_overflow_obligation_cycle(&self,cycle:&[PredicateObligation<'tcx>])->!{");
  signature(select,"pub fn new(infcx:&'cx InferCtxt<'tcx>)->SelectionContext<'cx,'tcx>{");
  signature(selection,"pub fn try_evaluate_obligations(&self)->TraitErrors<E>{");
  signature(selection,"pub fn register_obligations(&self,obligations:impl IntoIterator<Item=PredicateObligation<'tcx>>,){");
  for(const [fn,prefix] of [["normalize_projection_term",""],["normalize_inherent_projection","ty::"]])
    signature(solver,`pub fn ${fn}<'a,'b,'tcx>(selcx:&'a mut SelectionContext<'b,'tcx>,
      param_env:ty::ParamEnv<'tcx>,alias_term:ty::AliasTerm<'tcx>,cause:ObligationCause<'tcx>,depth:usize,
      obligations:&mut PredicateObligations<'tcx>,)->${prefix}Term<'tcx>{`);
  signature(solver,`pub fn const_of_item_or_delayed_bug<'tcx>(tcx:TyCtxt<'tcx>,def_id:DefId,
  )->ty::EarlyBinder<'tcx,ty::Const<'tcx>>{`);
  signature(query,"query clauses_of(key:DefId)->ty::GenericClauses<'tcx>{");
  signature(query,"query type_of(key:DefId)->ty::EarlyBinder<'tcx,Ty<'tcx>>{");
  signature(ty.child("generics"),`pub fn instantiate_own(self,tcx:TyCtxt<'tcx>,args:GenericArgs<'tcx>,)
    ->impl Iterator<Item=(Unnormalized<'tcx,Clause<'tcx>>,Span)>+DoubleEndedIterator+ExactSizeIterator+Clone`);
  for(const field of fields)signature(query,`query ${field}(goal:CanonicalAliasGoal<'tcx>)
    ->Result<&'tcx Canonical<'tcx,canonical::QueryResponse<'tcx,NormalizationResult<'tcx>>>,NoSolution,>{`);
  const input=ctx.provide(data,"aliases",`import type {CanonicalQueryInput,Slot} from "${can}";
import type {InferCtxt,TyCtxtInferExt} from "${build}";
import type {Canonicalize} from "${ext}";
import type {ObligationCause} from "${cause.spec}";
import type {Span} from "rustc_middle/traits/@cause.inputs";
import type {UpcastFrom} from "${cast}";
import {Obligation} from "${ctor}";
import type {SliceIter} from "@rc2ts/collections";
import type {ExactSizeIterator} from "@rc2ts/compat";

type Id<T>=Slot<T,"DefId">;
type Args<T>=Slot<T,"GenericArgs">;
type Predicate<T>=Slot<T,"Predicate">;
type Clause<T>=Slot<T,"Clause">;
type ClauseKind<T>=Slot<T,"ClauseKind">;
type Ty<T>=Slot<T,"Ty">;
type Const<T>=Slot<T,"Const">;
interface Unnormalized<V>{skip_norm_wip():V}
interface Binder<T,V>{instantiate(cx:TyCtxt<T>,args:Args<T>):Unnormalized<V>}
export namespace ty{
    export interface ParamEnv<T>{caller_bounds():object}
    export interface Term<T>{as_const():Const<T>|null}
    export interface AliasTerm<T>{
        readonly args:Args<T>;
        readonly kind:{is_type():boolean};
        expect_ct():{type_of(cx:TyCtxt<T>):Unnormalized<Ty<T>>};
        expect_free_def_id():Id<T>;
    }
}
export interface ParamEnvAnd<T,V>{readonly param_env:ty.ParamEnv<T>;readonly value:V}
export type CanonicalAliasGoal<T>=CanonicalQueryInput<T,ParamEnvAnd<T,ty.AliasTerm<T>>>;
export interface NormalizationResult<T>{normalized_term:ty.Term<T>}
export type PredicateObligation<T>=Obligation<T,Predicate<T>>;
export const PredicateObligations={new<T>():PredicateObligation<T>[]{return []}};
export type ScrubbedTraitError<T>={tag:"TrueError"|"Ambiguity"}|{tag:"Cycle";data:readonly PredicateObligation<T>[]};
export interface TraitErrors<T> {no_errors():boolean;as_slice():readonly ScrubbedTraitError<T>[]}
export interface InferCtxtErrorExt<T>{
    err_ctxt():{report_overflow_obligation_cycle(cycle:readonly PredicateObligation<T>[]):never};
}
export interface Inference<T> extends InferCtxt<T>,InferCtxtErrorExt<T>{
    next_trait_solver():boolean;
    readonly SelectionContext:{new:(infcx:Inference<T>)=>SelectionContext<T>};
}
export interface SelectionContext<T>{readonly infcx:Inference<T>}
type Normalize<T>=(selcx:SelectionContext<T>,env:ty.ParamEnv<T>,alias:ty.AliasTerm<T>,cause:ObligationCause<T>,
    depth:number,obligations:PredicateObligation<T>[])=>ty.Term<T>;
export interface ObligationCtxt<T> extends Canonicalize<T>{
    readonly infcx:Inference<T>;
    register_obligations(iter:SliceIter<PredicateObligation<T>>|ExactSizeIterator<PredicateObligation<T>>):void;
    try_evaluate_obligations():TraitErrors<T>;
    readonly traits:{
        readonly normalize_projection_term:Normalize<T>;
        readonly normalize_inherent_projection:Normalize<T>;
    };
}
export interface TyCtxt<T> extends TyCtxtInferExt<T,ObligationCtxt<T>>{
    readonly sess:{opts:{actually_rustdoc:boolean}};
    readonly ty:{ClauseKind:{ConstArgHasType(ct:Const<T>,expected:Ty<T>):ClauseKind<T>}};
    readonly from_kind:UpcastFrom<TyCtxt<T>,ClauseKind<T>,Predicate<T>>;
    readonly from_clause:UpcastFrom<TyCtxt<T>,Clause<T>,Predicate<T>>;
    clauses_of(id:Id<T>):{instantiate_own(cx:TyCtxt<T>,args:Args<T>):ExactSizeIterator<readonly [Unnormalized<Clause<T>>,Span]>};
    type_of(id:Id<T>):Binder<T,{into():ty.Term<T>}>;
    readonly traits:{project:{const_of_item_or_delayed_bug(cx:TyCtxt<T>,id:Id<T>):Binder<T,{into():ty.Term<T>}>}};
}
export {Obligation};
`);
  const providers=ctx.provide(query,"aliases",`import type {CanonicalQueryResponse} from "${can}";
import type {TyCtxt,CanonicalAliasGoal,NormalizationResult} from "${input}";
import type {Result} from "@rc2ts/compat";
import type {NoSolution} from "${noSolution}";
type Provider<T>=(tcx:TyCtxt<T>,goal:CanonicalAliasGoal<T>)=>Result<CanonicalQueryResponse<T,NormalizationResult<T>>,NoSolution>;
export interface Providers<T>{
${fields.map(field=>"    "+field+"?:Provider<T>;").join("\n")}
}
`);
  return {input,providers,build,can,cause:cause.spec,ext,noSolution};
}
