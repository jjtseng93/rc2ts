import {providerChildren} from "./provider-children";
import {witnessQueries} from "./witness-queries";
import {candidateQueries} from "./candidate-queries";
import {traitQueryProviders} from "./trait-query-providers";
import {bind,read,print} from "./choice-head";
import {sections,distinct} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {sameBinding} from "./input-shapes";
import {verifyEvent} from "./linked-schema";
import {stringToken} from "./record-code";
import type {RecordIndex,RecordScope} from "./record-index";
import {selectionInputs} from "./selection-inputs";
import {need} from "./traversal-model";
import {readDirective,type Directives} from "./use";

function imports(scope:RecordScope,row:Row,required:Row){
  const used=new Set(required),dir:Directives={uses:[],modules:[]};
  for(let i=0;i<row.length;){
    const next=readDirective(row,i,dir);
    need(next&&next>i,"expected imports");
    i=next;
  }
  for(const use of dir.uses){
    const local=scope.find([use.local]);
    need(local&&sameBinding(scope.find(use.path),local),"mismatched query import "+use.local);
    need(!use.glob&&!use.vis&&!use.extern&&use.path.at(-1)===use.local&&used.delete(use.local),"unexpected canonical import");
  }
  need(!used.size&&!dir.modules.length,"missing canonical dependency");
}

export function canonicalProviders(tokens:Row,get:()=>RecordIndex,debug:boolean){
  const children=providerChildren(tokens,get);
  if(children)return children;
  if(tokens.includes("fold_regions")&&tokens.includes("QueryRegionConstraint"))return witnessQueries(tokens,get,debug);
  if(tokens.includes("CodegenObligationError")&&tokens.includes("SelectionContext"))return candidateQueries(tokens,get);
  if(tokens.includes("enter_canonical_trait_query")&&tokens.includes("Providers"))return traitQueryProviders(tokens,get,debug);
  if(!tokens.includes("build_with_canonical")||!tokens.includes("Providers"))return;
  const {header,imports:uses,items,footer}=sections(tokens);
  if(items.length!==2)return;
  const [registration,query]=items;
  const key=bind(registration.body,"pub(crate) fn @provide(@p:&mut Providers){*@p=Providers{@evaluate_obligation,..*@p};}");
  if(!key)return;
  const a=read(query.body,`fn @evaluate_obligation<'@tcx>(
    @tcx: TyCtxt<'@tcx>,
    @canonical_goal: CanonicalPredicateGoal<'@tcx>,
) -> Result<EvaluationResult, OverflowError> {
    assert!(!@tcx.next_trait_solver_globally());
    debug!(@@message0, @canonical_goal);
    let (ref @infcx, @goal, @_var_values) =
        @tcx.infer_ctxt().build_with_canonical(DUMMY_SP, &@canonical_goal);
    debug!(@@message1, @goal);
    let ParamEnvAnd { @param_env, value: @predicate } = @goal;

    if !@tcx.disable_trait_solver_fast_paths() && implicit_fast_path(@tcx, @predicate, @param_env) {
        return Ok(EvaluationResult::EvaluatedToOk);
    }

    let mut @selcx = SelectionContext::with_query_mode(@infcx, TraitQueryMode::Canonical);
    let @obligation = Obligation::new(@tcx, ObligationCause::dummy(), @param_env, @predicate);

    @selcx.evaluate_root_obligation(&@obligation)
}`,key);
  const ctx=get();
  imports(ctx.scope,uses,["TyCtxtInferExt","Providers","TyCtxt","ParamEnvAnd","DUMMY_SP","CanonicalPredicateGoal",
    "EvaluationResult","Obligation","ObligationCause","OverflowError","SelectionContext","TraitQueryMode",
    "implicit_fast_path","debug"]);
  distinct([a.p[0],a.evaluate_obligation[0],a.provide[0]]);
  distinct([a.tcx[0],a.canonical_goal[0],a.infcx[0],a.goal[0],a._var_values[0],a.param_env[0],a.predicate[0],a.selcx[0],a.obligation[0]]);
  const logs=[a.canonical_goal,a.goal].map((arg,i)=>{
    const word=a["message"+i],message=stringToken(word[0]);
    need(message!==undefined&&message.split("{:#?}").length===2,"debug value");
    verifyEvent(ctx.scope,"debug",[...word,",",...arg]);
    return JSON.stringify(message);
  });
  const inputs=selectionInputs(ctx,a.evaluate_obligation[0],debug);
  const fn=print(a,`function @evaluate_obligation<@tcx>(
    @tcx: TyCtxt<@tcx>,
    @canonical_goal: CanonicalPredicateGoal<@tcx>,
): Result<EvaluationResult, OverflowError> {
    assert(!@tcx.next_trait_solver_globally());
    debug(#0)?.(@canonical_goal);
    let {@infcx, value: @goal, args: @_var_values} =
        @tcx.infer_ctxt().build_with_canonical(DUMMY_SP, @canonical_goal);
    debug(#1)?.(@goal);
    let { @param_env, value: @predicate } = @goal;

    if (!@tcx.disable_trait_solver_fast_paths() && implicit_fast_path(@tcx, @predicate, @param_env)) {
        return Ok(EvaluationResult.EvaluatedToOk);
    }

    let @selcx = SelectionContext.with_query_mode(@infcx, TraitQueryMode.Canonical);
    let @obligation = Obligation.new(@tcx, ObligationCause.dummy<@tcx>(), @param_env, @predicate, UpcastFrom());

    return @selcx.evaluate_root_obligation(@obligation);
}`).replace(/#(\d+)/g,(_,i)=>logs[Number(i)]);
  return [...header,`import { Providers, TyCtxt, CanonicalPredicateGoal, EvaluationResult, Obligation, ObligationCause, OverflowError, SelectionContext, TraitQueryMode, implicit_fast_path, DUMMY_SP, UpcastFrom, Result, Ok, assert, debug } from "${inputs}";`,"",
    ...registration.docs,...registration.comments,print(a,`export function @provide<@tcx>(@p: Providers<@tcx>) {
    @p.@evaluate_obligation = @evaluate_obligation;
}`),"",...query.docs,...query.comments,fn,...footer,""].join("\n");
}
