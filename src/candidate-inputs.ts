import {definition} from "./expansion-bridge";
import {implSourceMap} from "./impl-source-map";
import {obligationConstructor} from "./inherent-cast";
import {parts} from "./item-syntax";
import type {RecordIndex,RecordScope} from "./record-index";
import {typeName} from "./record-fields";
import {signature} from "./lint-handler";
import {obligationCause} from "./obligation-cause";
import {need} from "./traversal-model";

export function candidateInputs(ctx:RecordIndex,field:string){
  const s=ctx.scope;
  const traits=definition(s,"CodegenObligationError","enum","rustc_middle::traits");
  definition(s,"ImplSource","enum",traits.id);
  definition(s,"SelectionError","enum",traits.id);
  definition(s,"ObligationCause","struct",traits.id);
  const ty=definition(s,"PseudoCanonicalInput","struct","rustc_middle::ty");
  definition(s,"TyCtxt","struct",ty.id+"::context");
  definition(s,"ty::TraitRef","type",ty.id+"::predicate");
  const span=definition(traits,"Span","struct","rustc_span::span_encoding");
  const query=definition(s,"rustc_middle::query::Providers","struct","rustc_middle::queries");
  const infer=definition(s,"TyCtxtInferExt","trait","rustc_infer::infer");
  const select=definition(s,"SelectionContext","struct","rustc_trait_selection::traits::select");
  const selection=definition(s,"FulfillmentErrorCode","enum","rustc_trait_selection::traits");
  const engine=definition(s,"ObligationCtxt","struct",selection.id+"::engine");
  const diagnostic=definition(s,"InferCtxtErrorExt","trait","rustc_trait_selection::error_reporting");
  const overflow=diagnostic.child("traits")?.child("overflow");
  const visit=definition(s,"TypeVisitableExt","trait","rustc_type_ir::visit");
  const o=s.find(["Obligation"]);
  need(o?.owner.id==="rustc_infer::traits"&&o.kind==="struct"&&o.name==="Obligation","candidate obligation");
  const upcast=definition(o.owner,"Upcast","trait","rustc_type_ir::upcast");
  signature(upcast,"impl<I,T,U> Upcast<I,U> for T where U:UpcastFrom<I,T>,{fn upcast(self,interner:I)->U{U::upcast_from(self,interner)}}");
  const cast=ctx.link(upcast);
  const {ctor}=obligationConstructor(ctx,o,"with_depth",cast);
  const cause=obligationCause(ctx,traits);
  const map=implSourceMap(ctx,traits);
  need(s.macro(["bug"])?.owner.id==="rustc_span::macros","candidate bug macro");
  for(const name of ["Some","None","Ok","Err","Result","unreachable"])need(s.prelude(name),"candidate prelude "+name);
  signature(query,`query ${field}(key:PseudoCanonicalInput<'tcx,ty::TraitRef<'tcx>>)
    ->Result<&'tcx ImplSource<'tcx,()>,CodegenObligationError>{`);
  signature(query,"query def_span(def_id:DefId)->Span{");
  signature(ty,"pub struct PseudoCanonicalInput<'tcx,T>{pub typing_env:TypingEnv<'tcx>,pub value:T,}");
  signature(ty.child("normalize_erasing_regions"),`pub fn debug_assert_fully_normalized(self,
    typing_env:ty::TypingEnv<'tcx>,value:impl TypeFoldable<TyCtxt<'tcx>>+Eq,){`);
  signature(ty.child("erase_regions"),`pub fn erase_and_anonymize_regions<T>(self,value:T)->T
    where T:TypeFoldable<TyCtxt<'tcx>>,{`);
  signature(visit,"fn has_non_region_infer(&self)->bool");
  signature(infer,"fn infer_ctxt(self)->InferCtxtBuilder<'tcx>{");
  signature(infer,"pub fn ignoring_regions(mut self)->Self{");
  signature(infer,"pub fn build_with_typing_env(mut self,typing_env:TypingEnv<'tcx>,)->(InferCtxt<'tcx>,ty::ParamEnv<'tcx>){");
  signature(infer,"pub fn deeply_resolve_ignoring_regions<T>(&self,value:T)->T where T:TypeFoldable<TyCtxt<'tcx>>,{");
  signature(o.owner,"pub type Selection<'tcx>=ImplSource<'tcx,PredicateObligation<'tcx>>;");
  signature(o.owner,"pub type TraitObligation<'tcx>=Obligation<'tcx,ty::TraitClause<'tcx>>;");
  signature(traits,"pub type SelectionResult<'tcx,T>=Result<Option<T>,SelectionError<'tcx>>;");
  signature(traits,"pub enum CodegenObligationError{Ambiguity,Unimplemented,UnconstrainedParam(ErrorGuaranteed),}");
  signature(select,"pub fn new(infcx:&'cx InferCtxt<'tcx>)->SelectionContext<'cx,'tcx>{");
  signature(select,"pub fn select(&mut self,obligation:&TraitObligation<'tcx>,)->SelectionResult<'tcx,Selection<'tcx>>{");
  signature(engine,"pub fn new_with_diagnostics(infcx:&'a InferCtxt<'tcx>)->Self{");
  signature(engine,"pub fn register_obligation(&self,obligation:PredicateObligation<'tcx>){");
  signature(engine,"pub fn evaluate_obligations_error_on_ambiguity(&self)->TraitErrors<E>{");
  const errors=o.owner.child("engine");
  signature(errors,"pub fn no_errors(&self)->bool{");
  signature(errors,"pub fn as_slice(&self)->&[E]{");
  signature(selection,"Ambiguity{overflow:Option<bool>,},");
  signature(selection,"Cycle(PredicateObligations<'tcx>),");
  signature(span,"pub fn is_dummy(self)->bool{");
  signature(diagnostic,"fn err_ctxt(&self)->TypeErrCtxt<'_,'tcx>{");
  signature(overflow,"pub fn report_overflow_obligation<T>(&self,obligation:&Obligation<'tcx,T>,suggest_increasing_limit:bool,)->!");
  signature(overflow,"pub fn report_overflow_obligation_cycle(&self,cycle:&[PredicateObligation<'tcx>])->!{");
  function variantTags(owner:RecordScope,name:string){
    const d=owner.source().items.get(name);
    need(d?.row[d.start]==="enum","candidate error variants");
    return parts(d.row.slice(d.row.indexOf("{")+1,-1),true).map(row=>typeName(row[0]));
  }
  const sel=variantTags(traits,"SelectionError"),fulfill=variantTags(selection,"FulfillmentErrorCode");
  need(sel.includes("Unimplemented")&&fulfill.includes("Ambiguity")&&fulfill.includes("Cycle"),"candidate variants");
  const error=definition(traits,"ErrorGuaranteed","struct","rustc_span");
  const guar=ctx.typeImport(s,[error.id,"ErrorGuaranteed"],true);
  return ctx.provide(s,"inputs",`import type {UpcastFrom} from "${cast}";
import type {ImplSource} from "${map}";
export {type ImplSource,map} from "${map}";
import type {Slot,DefId} from "${traits.id.replaceAll("::","/")}/@impl.inputs";
import type {Span} from "rustc_middle/traits/@cause.inputs";
import {Obligation} from "${ctor}";
import type {Result} from "@rc2ts/compat";
export {Obligation};
export {ObligationCause} from "${cause.spec}";
export {type Result,Ok,Err,bug,unreachable} from "@rc2ts/compat";
export {debug} from "@rc2ts/host";
import type {ErrorGuaranteed} from "${guar}";
export type {ErrorGuaranteed};
export type CodegenObligationError={kind:"Ambiguity"}|{kind:"Unimplemented"}|{kind:"UnconstrainedParam";data:ErrorGuaranteed};
export const CodegenObligationError={
    get Ambiguity():CodegenObligationError{return {kind:"Ambiguity"}},
    get Unimplemented():CodegenObligationError{return {kind:"Unimplemented"}},
    UnconstrainedParam(data:ErrorGuaranteed):CodegenObligationError{return {kind:"UnconstrainedParam",data}},
};
export type SelectionError<T>={kind:"Unimplemented"}|{kind:${sel.filter(t=>t!=="Unimplemented").map(t=>JSON.stringify(t)).join("|")};data:Slot<T,"SelectionErrorData">};
export type PredicateObligation<T>=Obligation<T,Slot<T,"Predicate">>;
type TraitObligation<T>=Obligation<T,Slot<T,"TraitClause">>;
export type FulfillmentErrorCode<T>=
    | {kind:"Ambiguity";overflow:boolean|null}
    | {kind:"Cycle";data:readonly PredicateObligation<T>[]}
    | {kind:${fulfill.filter(t=>t!=="Cycle"&&t!=="Ambiguity").map(t=>JSON.stringify(t)).join("|")}};
export interface FulfillmentError<T>{obligation:PredicateObligation<T>;code:FulfillmentErrorCode<T>}
interface TraitErrors<T>{no_errors():boolean;as_slice():readonly FulfillmentError<T>[]}
export namespace ty{
    export type TraitRef<T>=Slot<T,"TraitRef">&object;
    export type TypingEnv<T>=Slot<T,"TypingEnv">;
    export interface ParamEnv<T>{caller_bounds():object}
}
export interface PseudoCanonicalInput<T,V>{typing_env:ty.TypingEnv<T>;value:V}
export interface TypeVisitableExt{has_non_region_infer():boolean}
export interface SelectionContext<T>{
    select(obligation:TraitObligation<T>):Result<ImplSource<T,PredicateObligation<T>>|null,SelectionError<T>>;
}
export interface ObligationCtxt<T>{
    register_obligation(item:PredicateObligation<T>):void;
    evaluate_obligations_error_on_ambiguity():TraitErrors<T>;
}
export interface InferCtxtErrorExt<T>{
    err_ctxt():{
        report_overflow_obligation(item:PredicateObligation<T>,suggest:boolean):never;
        report_overflow_obligation_cycle(cycle:readonly PredicateObligation<T>[]):never;
    };
}
export interface InferCtxt<T> extends InferCtxtErrorExt<T>{
    readonly SelectionContext:{new:(icx:InferCtxt<T>)=>SelectionContext<T>};
    readonly ObligationCtxt:{new_with_diagnostics(icx:InferCtxt<T>):ObligationCtxt<T>};
    deeply_resolve_ignoring_regions(value:ImplSource<T,void>):ImplSource<T,void>;
}
export interface Builder<T>{
    ignoring_regions():Builder<T>;
    build_with_typing_env(env:ty.TypingEnv<T>):{infcx:InferCtxt<T>;param_env:ty.ParamEnv<T>};
}
export interface TyCtxtInferExt<T>{infer_ctxt():Builder<T>}
export interface TyCtxt<T> extends TyCtxtInferExt<T>{
    debug_assert_fully_normalized(env:ty.TypingEnv<T>,item:ty.TraitRef<T>):void;
    readonly from_trait_ref:UpcastFrom<TyCtxt<T>,ty.TraitRef<T>,Slot<T,"TraitClause">>;
    def_span(id:DefId):Span;
    readonly Span:{is_dummy(span:Span):boolean};
    erase_and_anonymize_regions(item:ImplSource<T,void>):ImplSource<T,void>&TypeVisitableExt;
    dcx():{span_delayed_bug(span:Span,message:string):ErrorGuaranteed};
    readonly arena:{alloc(item:ImplSource<T,void>):ImplSource<T,void>};
}
`);
}
