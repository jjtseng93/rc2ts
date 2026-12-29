import {definition} from "./expansion-bridge";
import {goalInputs} from "./goal-inputs";
import {signature} from "./lint-handler";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";

export type Operation={kind:"Normalize";value:string;helper:string}|{kind:"ProvePredicate"|"AscribeUserType"};

export function typeOpInputs(ctx:RecordIndex,ops:ReadonlyMap<string,Operation>){
  const s=ctx.scope;
  const {query,ty,can,build,ext,noSolution,cause,infer,selection}=goalInputs(ctx);
  const data=definition(s,"rustc_middle::traits::query::CanonicalTypeOpNormalizeGoal","type","rustc_middle::traits::query");
  for(const name of ["Normalize","AscribeUserType","ProvePredicate"]){
    const op=s.find([name]);
    need(op?.kind==="struct"&&op.name===name&&op.owner.id===data.id+"::type_op"&&op.owner.parent?.()===data,"type operation input "+name);
  }
  definition(s,"CanonicalQueryInput","type","rustc_middle::infer::canonical");
  definition(s,"QueryResponse","struct","rustc_middle::infer::canonical");
  definition(s,"Ty","struct",ty.id);
  definition(s,"ParamEnvAnd","struct",ty.id);
  definition(s,"Clause","struct",ty.id+"::predicate");
  for(const t of ["FnSig","PolyFnSig"])definition(s,t,"type",ty.id+"::sty");
  definition(s,"ObligationCtxt","struct",selection.id);
  definition(s,"ObligationCause","struct","rustc_middle::traits");
  definition(s,"DUMMY_SP","const","rustc_span::span_encoding");
  definition(s,"TypeFoldable","trait","rustc_type_ir::fold");
  const at=definition(s,"QueryNormalizeExt","trait","rustc_trait_selection::traits::query::normalize");
  const result=definition(s,"Normalized","struct","rustc_infer::traits::project");
  const prove=definition(s,"type_op_prove_predicate_with_cause","fn","rustc_trait_selection::traits::query::type_op::prove_predicate");
  const ascribe=definition(s,"type_op_ascribe_user_type_with_span","fn","rustc_trait_selection::traits::query::type_op::ascribe_user_type");
  const normalize=ascribe.parent?.()?.child("normalize");
  need(normalize?.id==="rustc_trait_selection::traits::query::type_op::normalize"&&
    s.prelude("Ok")&&s.prelude("Result"),"type operation scope");
  signature(data,"pub struct AscribeUserType<'tcx>{pub mir_ty:Ty<'tcx>,pub user_ty:UserType<'tcx>,}");
  signature(data,"pub struct ProvePredicate<'tcx>{pub predicate:Predicate<'tcx>,}");
  const unnormalized=ty.find(["Unnormalized"]);
  need(unnormalized?.owner.local,"unnormalized type operation");
  const raw=unnormalized.owner.find(["ir","Unnormalized"])??unnormalized;
  signature(raw.owner,"pub fn skip_normalization(self)->T{self.value}");
  signature(data,"pub struct Normalize<'tcx,T>{pub value:Unnormalized<'tcx,T>,}");
  signature(ty,"pub struct ParamEnvAnd<'tcx,T>{pub param_env:ParamEnv<'tcx>,pub value:T,}");
  signature(result,"pub struct Normalized<'tcx,T>{pub value:T,pub obligations:PredicateObligations<'tcx>,}");
  signature(ascribe,`pub fn type_op_ascribe_user_type_with_span<'tcx>(
    ocx:&ObligationCtxt<'_,'tcx>,key:ParamEnvAnd<'tcx,AscribeUserType<'tcx>>,span:Span,
  )->Result<(),NoSolution>{`);
  signature(infer.child("at"),`pub fn at<'a>(&'a self,cause:&'a ObligationCause<'tcx>,param_env:ty::ParamEnv<'tcx>,)->At<'a,'tcx>{`);
  signature(at,`fn query_normalize<T>(self,value:T)->Result<Normalized<'tcx,T>,NoSolution>
    where T:TypeFoldable<TyCtxt<'tcx>>,{`);
  signature(selection,"pub fn register_obligations(&self,obligations:impl IntoIterator<Item=PredicateObligation<'tcx>>,) {");
  signature(data,"pub type CanonicalTypeOpNormalizeGoal<'tcx,T>=CanonicalQueryInput<'tcx,ty::ParamEnvAnd<'tcx,type_op::Normalize<'tcx,T>>>;");
  const fields:string[]=[];
  for(const [name,action] of ops){
    const {kind}=action;
    let type="()",input="",answer="[]",key=kind+"<T>";
    if(action.kind==="Normalize"){
      need(["Ty","Clause","PolyFnSig","FnSig"].includes(action.value),"unknown normalization value");
      type=(action.value==="Ty"?"":"ty::")+action.value+"<'tcx>";
      input=","+type;
      answer=action.value+"<T>";
      key="Normalize<T,"+answer+">";
    }else signature(data,`pub type CanonicalTypeOp${kind}Goal<'tcx>=CanonicalQueryInput<'tcx,ty::ParamEnvAnd<'tcx,type_op::${kind}<'tcx>>>;`);
    signature(query,`query ${name}(goal:CanonicalTypeOp${kind}Goal<'tcx${input}>)
      ->Result<&'tcx Canonical<'tcx,canonical::QueryResponse<'tcx,${type}>>,NoSolution,>{`);
    fields.push(`    ${name}?(tcx:TyCtxt<T>,key:CanonicalQueryInput<T,ParamEnvAnd<T,${key}>>):Result<CanonicalQueryResponse<T,${answer}>,NoSolution>;`);
  }
  const proof=ctx.link(prove),norm=ctx.link(normalize);
  const context=ctx.provide(ascribe,"operations",`import type {ObligationCtxt as Proof,ParamEnvAnd,Obligation,ty} from "./prove_predicate.imports";
import type {Slot} from "${can}";
import type {InferCtxt,TyCtxtInferExt} from "${build}";
import type {Canonicalize} from "${ext}";
import type {ObligationCause} from "${cause.spec}";
import type {Span} from "rustc_middle/traits/@cause.inputs";
import type {NoSolution} from "${noSolution}";
import type {Result} from "@rc2ts/compat";
export type {ParamEnvAnd};
export type Ty<T>=Slot<T,"Ty">;
export type Clause<T>=Slot<T,"Clause">;
export type FnSig<T>=Slot<T,"FnSig">;
export type PolyFnSig<T>=Slot<T,"PolyFnSig">;
export interface AscribeUserType<T>{readonly mir_ty:Ty<T>;readonly user_ty:Slot<T,"UserType">}
type PredicateObligations<T>=readonly Obligation<T,ty.Predicate<T>>[];
export interface Normalized<T,V>{value:V;obligations:PredicateObligations<T>}
export interface QueryNormalizeExt<T>{
    query_normalize<V>(value:V):Result<Normalized<T,V>,NoSolution>;
}
export interface ObligationCtxt<T> extends Canonicalize<T>,Proof<T>{
    readonly infcx:InferCtxt<T>&Proof<T>["infcx"]&{
        at(cause:ObligationCause<T>,env:ty.ParamEnv<T>):QueryNormalizeExt<T>;
    };
    register_obligations(items:PredicateObligations<T>):void;
    type_op_ascribe_user_type_with_span(ocx:ObligationCtxt<T>,key:ParamEnvAnd<T,AscribeUserType<T>>,span:Span):Result<[],NoSolution>;
}
export interface TyCtxt<T> extends TyCtxtInferExt<T,ObligationCtxt<T>>{}
`);
  const providers=ctx.provide(query,"operations",`import type {CanonicalQueryInput,CanonicalQueryResponse} from "${can}";
import type {TyCtxt,ParamEnvAnd,Ty,Clause,FnSig,PolyFnSig,AscribeUserType} from "${context}";
import type {ProvePredicate} from "${proof}";
import type {Normalize} from "${norm}";
import type {Result} from "@rc2ts/compat";
import type {NoSolution} from "${noSolution}";
export interface Providers<T>{
${fields.join("\n")}
}
`);
  return {context,proof,norm,cause:cause.spec,can,build,ext,noSolution,providers};
}
