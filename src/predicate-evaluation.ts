import {engineInputs} from "./bound-engine";
import {definition,distinct,sections} from "./expansion-bridge";
import {binding} from "./flow-bindings";
import {obligationConstructor} from "./inherent-cast";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {same} from "./query-contract";
import {predicateTypes} from "./query-proof";
import {queryRegions} from "./query-regions";
import type {RecordIndex} from "./record-index";
import {requireShape,shape} from "./record-repetitions";
import {selectionCore} from "./selection-inputs";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";
import {evaluationBindings} from "./evaluation-bindings";

function goals(ctx:RecordIndex){
  const s=ctx.scope;
  const alias=definition(s,"Goal","type","rustc_middle::traits::solve");
  signature(alias,"pub type Goal<'tcx,P>=ir::solve::Goal<TyCtxt<'tcx>,P>;");
  const ir=definition(alias,"ir::solve::Goal","struct","rustc_type_ir::solve");
  const record="pub struct Goal<I:Interner,P>{pub param_env:I::ParamEnv,pub predicate:P,}";
  const ctor=`impl<I:Interner,P>Goal<I,P>{
    pub fn new(cx:I,param_env:I::ParamEnv,predicate:impl Upcast<I,P>)->Goal<I,P>{
      Goal{param_env,predicate:predicate.upcast(cx)}}`;
  signature(ir,record);
  signature(ir,ctor);
  const up=definition(s,"ty::Upcast","trait","rustc_type_ir::upcast");
  same(ir,"Upcast",binding(up,"Upcast"));
  signature(up,"impl<I,T,U> Upcast<I,U> for T where U:UpcastFrom<I,T>,{fn upcast(self,interner:I)->U{U::upcast_from(self,interner)}}");
  signature(up,"impl<I,T> UpcastFrom<I,T> for T{fn upcast_from(from:T,_tcx:I)->Self{from}}");
  need(ctx.recordExport?.(up,"UpcastFrom","export function UpcastFrom<I, T>()"),"identity upcast");
  const code=`export type Goal<I,P>={param_env:ParamEnv<I>,predicate:P}
export const Goal={
 new<I,P>(cx:I,param_env:ParamEnv<I>,predicate:Upcast<I,P>):Goal<I,P>{
    return {param_env,predicate:predicate.upcast(cx)}
 }
}`;
  checkSimilarity(ir.id+"::Goal",record+ctor+"}",code);
  return {code,cast:ctx.link(up)};
}

function inputs(ctx:RecordIndex,debug:boolean){
  const s=ctx.scope;
  const expand=definition(s,"extension","macro","rustc_macros");
  signature(expand,"#[proc_macro_attribute] pub fn extension(attr:TokenStream,input:TokenStream)->TokenStream{extension::extension(attr,input)}");
  signature(expand.child("extension"),`quote!{
    #(#attrs)* #vis trait #trait_ {#(#headers)*}
    impl #generics #trait_ for #self_ty #wc {#(#items)*}
  }.into()`);
  const delegate=definition(s,"SolverDelegate","struct","rustc_trait_selection::solve::delegate");
  signature(delegate,`#[repr(transparent)]pub struct SolverDelegate<'tcx>(InferCtxt<'tcx>);
    impl<'a,'tcx> From<&'a InferCtxt<'tcx>> for &'a SolverDelegate<'tcx>{
      fn from(infcx:&'a InferCtxt<'tcx>)->Self{unsafe{std::mem::transmute(infcx)}}
    }`);
  const target=definition(s,"SolverDelegateEvalExt","trait","rustc_next_trait_solver::solve::eval_ctxt");
  signature(target,"fn root_goal_may_hold_opaque_types_jank(&self,goal:Goal<Self::Interner,<Self::Interner as Interner>::Predicate>,)->bool;");
  const infer=definition(s,"InferCtxt","struct","rustc_infer::infer");
  same(delegate,"InferCtxt",binding(s,"InferCtxt"));
  const snap=infer.child("snapshot");
  signature(snap,"pub fn probe<R,F>(&self,f:F)->R where F:FnOnce(&CombinedSnapshot<'tcx>)->R,");
  for(const what of ["opaque_types","region_constraints"])
    signature(snap,"pub fn "+what+"_added_in_snapshot(&self,snapshot:&CombinedSnapshot<'tcx>)->bool");
  signature(infer.child("canonical")?.child("canonicalizer"),`pub fn canonicalize_query<V>(&self,
    value:ty::ParamEnvAnd<'tcx,V>,query_state:&mut OriginalQueryValues<'tcx>,
  )->CanonicalQueryInput<'tcx,ty::ParamEnvAnd<'tcx,V>>`);
  const env=definition(s,"ty::ParamEnv","struct","rustc_middle::ty");
  signature(env,"pub fn and<T:TypeVisitable<TyCtxt<'tcx>>>(self,value:T)->ParamEnvAnd<'tcx,T>{ParamEnvAnd{param_env:self,value}}");
  const result=definition(s,"EvaluationResult","enum","rustc_middle::traits::select");
  definition(s,"OverflowError","enum",result.id);
  signature(result,"#[derive(Copy,Clone,Debug,PartialEq,Eq,StableHash)]pub enum OverflowError{Error(ErrorGuaranteed),Canonical,}");
  need(ctx.recordExport?.(result,"EvaluationResultImpl","export const EvaluationResultImpl = {"),"evaluation methods");
  need(s.macro(["span_bug"])?.owner.id==="rustc_span::macros"&&s.prelude("assert")&&
    ["Result","Ok","Err"].every(t=>s.prelude(t))&&!s.macro(["assert"]),"overflow diagnostics");
  const owner=definition(s,"PredicateObligation","type","rustc_infer::traits");
  signature(owner,"pub type PredicateObligation<'tcx>=Obligation<'tcx,ty::Predicate<'tcx>>;");
  const ob=binding(owner,"Obligation","struct");
  const predicate=s.find(["ty","Predicate"]);
  need(predicate,"interned predicate");
  same(owner,"ty::Predicate",predicate);
  const engine=definition(s,"ObligationCtxt","struct","rustc_trait_selection::traits::engine");
  const select=definition(s,"SelectionContext","struct","rustc_trait_selection::traits::select");
  const {spec,traits}=engineInputs(ctx,engine);
  same(select,"PredicateObligation",binding(s,"PredicateObligation"));
  for(const key of ["EvaluationResult","OverflowError","InferCtxt"])same(select,key,binding(s,key));
  const {code,cast}=goals(ctx);
  const {inputs,ctor}=obligationConstructor(ctx,ob,"with_depth",cast);
  const proof=traits.child("util"),errors=owner.child("engine"),fmt=owner.child("structural_impls");
  need(proof&&errors&&fmt,"predicate owners");
  const traitsCode=ctx.load(errors),debugCode=ctx.load(fmt);
  need(traitsCode?.includes("export enum ScrubbedTraitError")&&traitsCode.includes("public is_true_error(self:Self)")&&
    debugCode?.includes("export class Obligation<"),"scrubbed errors and obligation Debug");
  const types=predicateTypes(ctx,proof,inputs);
  const shared=selectionCore(ctx,debug,infer,select,result,traits,types,ctor);
  const regions=queryRegions(ctx,debug,["OriginalQueryValues"]);
  return {code,cast,shared,engine:spec,regions:regions.spec,result:ctx.link(result),errors:ctx.relative(errors),debug:ctx.relative(fmt)};
}

export function predicateEvaluation(input:Row,get:()=>RecordIndex,debug:boolean){
  if(!["extension","canonicalize_query","evaluate_obligations_error_on_ambiguity","evaluate_root_obligation"].every(k=>input.includes(k)))return;
  const {items,imports,header,footer}=sections(input);
  if(items.length!==1||!shape(imports,`use rustc_infer::traits::solve::Goal;
use rustc_macros::extension;
use rustc_middle::ty;
use rustc_next_trait_solver::solve::SolverDelegateEvalExt;
use rustc_span::span_bug;
use crate::infer::InferCtxt;
use crate::infer::canonical::OriginalQueryValues;
use crate::solve::SolverDelegate;
use crate::traits::{
    EvaluationResult, ObligationCtxt, OverflowError, PredicateObligation, SelectionContext,
};`))return;
  const a:Record<string,string>=Object.create(null);
  requireShape(items[0].body,`#[extension(pub trait @InferCtxtExt<'tcx>)]
impl<'tcx> InferCtxt<'tcx> {

    fn @predicate_may_hold(&self, @obligation: &PredicateObligation<'tcx>) -> bool {
        self.@evaluate_obligation_no_overflow(@obligation).may_apply()
    }

    fn @predicate_may_hold_opaque_types_jank(&self, @obligation: &PredicateObligation<'tcx>) -> bool {
        if self.next_trait_solver() {
            self.@goal_may_hold_opaque_types_jank(Goal::new(
                self.tcx,
                @obligation.param_env,
                @obligation.predicate,
            ))
        } else {
            self.@predicate_may_hold(@obligation)
        }
    }

    fn @goal_may_hold_opaque_types_jank(&self, @goal: Goal<'tcx, ty::Predicate<'tcx>>) -> bool {
        assert!(self.next_trait_solver());
        <&SolverDelegate<'tcx>>::from(self).root_goal_may_hold_opaque_types_jank(@goal)
    }














    fn @predicate_must_hold_considering_regions(
        &self,
        @obligation: &PredicateObligation<'tcx>,
    ) -> bool {
        self.@evaluate_obligation_no_overflow(@obligation).must_apply_considering_regions()
    }



    fn @predicate_must_hold_modulo_regions(&self, @obligation: &PredicateObligation<'tcx>) -> bool {
        self.@evaluate_obligation_no_overflow(@obligation).must_apply_modulo_regions()
    }

    fn evaluate_obligation(
        &self,
        @obligation: &PredicateObligation<'tcx>,
    ) -> Result<EvaluationResult, OverflowError> {
        let mut @_orig_values = OriginalQueryValues::default();
        let param_env = @obligation.param_env;
        if self.next_trait_solver() {
            self.probe(|@snapshot| {
                let @ocx = ObligationCtxt::new(self);
                @ocx.register_obligation(@obligation.clone());
                let mut result = EvaluationResult::EvaluatedToOk;
                for error in @ocx.evaluate_obligations_error_on_ambiguity() {
                    if error.is_true_error() {
                        return Ok(EvaluationResult::EvaluatedToErr);
                    } else {
                        result = result.max(EvaluationResult::EvaluatedToAmbig);
                    }
                }
                if self.opaque_types_added_in_snapshot(@snapshot) {
                    result = result.max(EvaluationResult::EvaluatedToOkModuloOpaqueTypes);
                } else if self.region_constraints_added_in_snapshot(@snapshot) {
                    result = result.max(EvaluationResult::EvaluatedToOkModuloRegions);
                }
                Ok(result)
            })
        } else {
            let @c_pred =
                self.canonicalize_query(param_env.and(@obligation.predicate), &mut @_orig_values);
            self.tcx.at(@obligation.cause.span).evaluate_obligation(@c_pred)
        }
    }


    fn @evaluate_obligation_no_overflow(
        &self,
        @obligation: &PredicateObligation<'tcx>,
    ) -> EvaluationResult {

        match self.evaluate_obligation(@obligation) {
            Ok(result) => result,
            Err(OverflowError::Canonical) => {
                let mut @selcx = SelectionContext::new(self);
                @selcx.evaluate_root_obligation(@obligation).unwrap_or_else(|r| match r {
                    OverflowError::Canonical => {
                        span_bug!(
                            @obligation.cause.span,
                            "Overflow should be caught earlier in standard query mode: {:?}, {:?}",
                            @obligation,
                            r,
                        )
                    }
                    OverflowError::Error(_) => EvaluationResult::EvaluatedToErr,
                })
            }
            Err(OverflowError::Error(_)) => EvaluationResult::EvaluatedToErr,
        }
    }
}`,a);
  distinct([...Object.values(a),"self","param_env","result","root","r","tcx","error","checked","impl","clone","cast","evaluated",
    "span_bug","assert","EvaluationResultImpl","SolverDelegate","evaluate_obligation","constructor","prototype"]);
  need(Object.values(a).every(n=>!imports.includes(n)),"shadowed predicate symbol");
  const ctx=get(),s=ctx.scope,api=ctx.relative(s,"api");
  ctx.provide(s,"api",evaluationBindings(inputs(ctx,debug)));
  return [...header,...items[0].docs,...items[0].comments,`import {Goal,ContextGoal,cast,SolverDelegateEvalExt,ty,span_bug,InferCtxt,OriginalQueryValues} from "${api}"
import {EvaluationResult,ObligationCtxt,OverflowError,PredicateObligation,SelectionContext,Result,Ok,bool,assert,clone,checked,impl,EvaluationResultImpl} from "${api}"

// repr(transparent) reference cast. The solver observes the same context.
const SolverDelegate={from<C>(infcx:SolverDelegateEvalExt<C>){return infcx}}

export abstract class ${a.InferCtxtExt}<tcx> extends InferCtxt<tcx>{
    ${a.predicate_may_hold}(${a.obligation}:PredicateObligation<tcx>):bool{
        let self=this
        return EvaluationResultImpl.may_apply(self.${a.evaluate_obligation_no_overflow}(${a.obligation}))
    }
    ${a.predicate_may_hold_opaque_types_jank}(${a.obligation}:PredicateObligation<tcx>):bool{
        let self=this
        if(self.next_trait_solver()){
            return self.${a.goal_may_hold_opaque_types_jank}(Goal.new(
                self.tcx,
                ${a.obligation}.param_env,
                cast(${a.obligation}.predicate),
            ))
        }else{
            return self.${a.predicate_may_hold}(${a.obligation})
        }
    }
    ${a.goal_may_hold_opaque_types_jank}(${a.goal}:ContextGoal<tcx,ty.Predicate<tcx>>):bool{
        let self=this
        assert(self.next_trait_solver())
        return SolverDelegate.from(self).root_goal_may_hold_opaque_types_jank(${a.goal})
    }
    ${a.predicate_must_hold_considering_regions}(${a.obligation}:PredicateObligation<tcx>):bool{
        let self=this
        return EvaluationResultImpl.must_apply_considering_regions(self.${a.evaluate_obligation_no_overflow}(${a.obligation}))
    }
    ${a.predicate_must_hold_modulo_regions}(${a.obligation}:PredicateObligation<tcx>):bool{
        let self=this
        return EvaluationResultImpl.must_apply_modulo_regions(self.${a.evaluate_obligation_no_overflow}(${a.obligation}))
    }
    evaluate_obligation(${a.obligation}:PredicateObligation<tcx>):Result<EvaluationResult,OverflowError>{
        let self=this
        let ${a._orig_values}=OriginalQueryValues.default<tcx>()
        let param_env=${a.obligation}.param_env
        if(self.next_trait_solver()){
            return self.probe(${a.snapshot}=>{
                let ${a.ocx}=ObligationCtxt.new(self)
                ${a.ocx}.register_obligation(clone(${a.obligation}))
                let result=EvaluationResult.EvaluatedToOk
                for(let error of ${a.ocx}.evaluate_obligations_error_on_ambiguity().errors??[]){
                    if(impl<tcx>().is_true_error(checked<tcx>(error))){
                        return Ok(EvaluationResult.EvaluatedToErr)
                    }else{
                        result=Math.max(result,EvaluationResult.EvaluatedToAmbig)
                    }
                }
                if(self.opaque_types_added_in_snapshot(${a.snapshot})){
                    result=Math.max(result,EvaluationResult.EvaluatedToOkModuloOpaqueTypes)
                }else if(self.region_constraints_added_in_snapshot(${a.snapshot})){
                    result=Math.max(result,EvaluationResult.EvaluatedToOkModuloRegions)
                }
                return Ok(result)
            })
        }else{
            let ${a.c_pred}=self.canonicalize_query(param_env.and(${a.obligation}.predicate),${a._orig_values})
            return self.tcx.at(${a.obligation}.cause.span).evaluate_obligation(${a.c_pred})
        }
    }
    ${a.evaluate_obligation_no_overflow}(${a.obligation}:PredicateObligation<tcx>):EvaluationResult{
        let self=this
        let evaluated=self.evaluate_obligation(${a.obligation})
        if("value" in evaluated)return evaluated.value
        if(evaluated.error.tag===OverflowError.Canonical.tag){
            let ${a.selcx}=SelectionContext.new(self)
            let root=${a.selcx}.evaluate_root_obligation(${a.obligation})
            if("value" in root)return root.value
            let r=root.error
            if(r.tag===OverflowError.Canonical.tag){
                span_bug(${a.obligation}.cause.span,
                    "Overflow should be caught earlier in standard query mode: {:?}, {:?}",
                    ${a.obligation},r)
            }
        }
        return EvaluationResult.EvaluatedToErr
    }
}`,...footer,""].join("\n");
}
