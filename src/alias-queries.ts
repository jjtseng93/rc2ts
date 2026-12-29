import {aliasInputs} from "./alias-goal-inputs";
import {bind,read,print} from "./choice-head";
import {distinct,type sections} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {verifyEvent} from "./linked-schema";
import {registrations} from "./query-registrations";
import {stringToken} from "./record-code";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import {sameImports} from "./use-groups";
import {visitorSource} from "./visitor-source";

const header=`fn @fn<'@t>(@cx:TyCtxt<'@t>,@key:CanonicalAliasGoal<'@t>,)
  ->Result<&'@t Canonical<'@t,QueryResponse<'@t,NormalizationResult<'@t>>>,NoSolution>{
    debug!(@@message,@key);
    @cx.infer_ctxt().enter_canonical_trait_query(&@key,
      |@ocx,ParamEnvAnd{param_env,value:@goal}|{`;
const result="Ok(NormalizationResult{normalized_term})},)}";
const free=`let @id=@goal.expect_free_def_id();
    let @list=@cx.clauses_of(@id).instantiate_own(@cx,@goal.args).map(|(@clause,@span)|{
        traits::Obligation::new(@cx,ObligationCause::dummy_with_span(@span),param_env,@clause.skip_norm_wip(),)
    });
    @ocx.register_obligations(@list);
    let normalized_term:ty::Term<'@t>=if @goal.kind.is_type(){
        @cx.type_of(@id).instantiate(@cx,@goal.args).skip_norm_wip().into()
    }else{
        traits::project::const_of_item_or_delayed_bug(@cx,@id).instantiate(@cx,@goal.args).skip_norm_wip().into()
    };
    @ocx.register_obligations(@check(@cx,param_env,normalized_term,@goal,));`;
const start=`let @sel=&mut SelectionContext::new(@ocx.infcx);
    let @cause=ObligationCause::dummy();
    let mut @list=PredicateObligations::new();
    let normalized_term=traits::@method(@sel,param_env,@goal,@cause,0,&mut @list,);
    @ocx.register_obligations(@list);`;
const cycle=`let @errors=@ocx.try_evaluate_obligations();
    if !@errors.no_errors(){
        if !@cx.sess.opts.actually_rustdoc{
            for @error in &@errors{
                if let ScrubbedTraitError::Cycle(@cycle)=&@error{
                    @ocx.infcx.err_ctxt().report_overflow_obligation_cycle(@cycle);
                }
            }
        }
        return Err(NoSolution);
    }`;

export function aliasQueries(tokens:Row,source:ReturnType<typeof sections>,get:()=>RecordIndex,debug:boolean){
  const {items,imports}=source;
  const [register,helper,...queries]=items,reg=registrations(register.body);
  if(!reg||!helper||!queries.length)return;
  need(sameImports(imports,`use rustc_infer::infer::TyCtxtInferExt;
use rustc_infer::infer::canonical::{Canonical, QueryResponse};
use rustc_infer::traits::PredicateObligations;
use rustc_middle::query::Providers;
use rustc_middle::ty::{self, ParamEnvAnd, TyCtxt};
use rustc_trait_selection::error_reporting::InferCtxtErrorExt;
use rustc_trait_selection::infer::InferCtxtBuilderExt;
use rustc_trait_selection::traits::query::normalize::NormalizationResult;
use rustc_trait_selection::traits::query::{CanonicalAliasGoal, NoSolution};
use rustc_trait_selection::traits::{self, ObligationCause, ScrubbedTraitError, SelectionContext};
use tracing::debug;`),"alias imports");
  const callee=read(helper.body,`fn @check<'@t>(@cx:TyCtxt<'@t>,@env:ty::ParamEnv<'@t>,
    @term:ty::Term<'@t>,@alias:ty::AliasTerm<'@t>,)->Option<traits::PredicateObligation<'@t>>{
    let @ct=@term.as_const()?;
    let @expected=@alias.expect_ct().type_of(@cx).skip_norm_wip();
    Some(traits::Obligation::new(@cx,ObligationCause::dummy(),@env,ty::ClauseKind::ConstArgHasType(@ct,@expected),))
  }`);
  distinct([...["cx","env","term","alias","ct","expected"].map(k=>callee[k][0]),"Obligation","ObligationCause"]);
  const ctx=get(),bindings=new Set(reg.fields);
  distinct([reg.fn,callee.check[0],...reg.fields,"Err","Ok","ObligationCause","Obligation","debug","FnOnce","NoSolution","PredicateObligations"]);
  const p=aliasInputs(ctx,reg.fields);
  const {notes}=visitorSource(tokens,()=>({a:{}}));
  const pre=notes(0,"use")+`import {TyCtxtInferExt} from "${p.build}";
import {Canonical,QueryResponse} from "${p.can}";
import {Providers} from "${p.providers}";
import {ty,ParamEnvAnd,TyCtxt,PredicateObligations,PredicateObligation,Obligation} from "${p.input}";
import {InferCtxtErrorExt,NormalizationResult,CanonicalAliasGoal,ScrubbedTraitError,SelectionContext} from "${p.input}";
import {InferCtxtBuilderExt} from "${p.ext}";
import {NoSolution} from "${p.noSolution}";
import {ObligationCause} from "${p.cause}";
import {FnOnce,SliceIter} from "@rc2ts/collections";
import {Option,Result,Ok,Err${debug?",debug_assert":""}} from "@rc2ts/compat";
import {debug} from "@rc2ts/host";`;
  const registration=notes(0,"fn",reg.fn)+reg.emit("tcx");
  const check=notes(0,"fn",callee.check[0])+print(callee,`function @check<@t>(
    @cx:TyCtxt<@t>,
    @env:ty.ParamEnv<@t>,
    @term:ty.Term<@t>,
    @alias:ty.AliasTerm<@t>,
):Option<PredicateObligation<@t>>{
    let @ct=@term.as_const();
    if(@ct===null)return null;
    let @expected=@alias.expect_ct().type_of(@cx).skip_norm_wip();
    return Obligation.new(
        @cx,
        ObligationCause.dummy(),
        @env,
        @cx.ty.ClauseKind.ConstArgHasType(@ct,@expected),
        @cx.from_kind,
    )
}`);
  const lines=queries.map(({body})=>{
    const simple=bind(body,header+free+result,{check:callee.check});
    const projection=!simple&&bind(body,header+"debug_assert!(!@ocx.infcx.next_trait_solver());"+start+cycle+result);
    const a=simple||projection||read(body,header+start+result);
    need(bindings.delete(a.fn[0]),"unknown alias query");
    need(simple||a.method[0]===(projection?"normalize_projection_term":"normalize_inherent_projection"),"projection method");
    const message=stringToken(a.message[0]);
    need(message!==undefined&&/^[^{}]*\{:#\?\}[^{}]*$/.test(message),"alias trace");
    verifyEvent(ctx.scope,"debug",[...a.message,",",...a.key]);
    const names=(keys:string)=>keys.split(" ").map(k=>a[k][0]);
    // The argument may shadow the original canonical alias, never the compiler context.
    distinct([a.cx[0],a.key[0],"debug","FnOnce"]);
    const reserved=["PredicateObligations","SliceIter","Err","Ok","Obligation","ObligationCause","NoSolution","debug_assert","param_env","normalized_term"];
    distinct([...reserved,...names(simple?"cx ocx goal id list clause span check":projection?"cx ocx goal list sel cause errors error cycle":"cx ocx goal list sel cause")]);
    const prefix=notes(0,"fn",a.fn[0])+print(a,`function @fn<@t>(
    @cx:TyCtxt<@t>,
    @key:CanonicalAliasGoal<@t>,
):Result<Canonical<@t,QueryResponse<@t,NormalizationResult<@t>>>,NoSolution>{
    debug(#trace)?.(@key);

    return @cx.infer_ctxt().enter_canonical_trait_query(
        @key,
        FnOnce({${simple?"lift":projection?"method":"direct"}:(@ocx,{param_env,value:@goal})=>{`)
      .replace("#trace",()=>JSON.stringify(message));
    let inner:string;
    if(simple){
      inner=print(a,`            let @id=@goal.expect_free_def_id();
            let @list=@cx.clauses_of(@id).instantiate_own(@cx,@goal.args).map(([@clause,@span])=>{
                return Obligation.new(
                    @cx,
                    ObligationCause.dummy_with_span(@span),
                    param_env,
                    @clause.skip_norm_wip(),
                    @cx.from_clause,
                )
            });
            @ocx.register_obligations(@list);
            let normalized_term:ty.Term<@t>=@goal.kind.is_type()
                ? @cx.type_of(@id).instantiate(@cx,@goal.args).skip_norm_wip().into()
                : @cx.traits.project.const_of_item_or_delayed_bug(@cx,@id)
                    .instantiate(@cx,@goal.args).skip_norm_wip().into();
            let $obligation=@check(@cx,param_env,normalized_term,@goal);
            @ocx.register_obligations(new SliceIter<PredicateObligation<@t>>($obligation===null?[]:[$obligation]));`);
    }else{
      inner=print(a,(debug&&projection?"            debug_assert(!@ocx.infcx.next_trait_solver());\n":"")+`            let @sel=@ocx.infcx.SelectionContext.new(@ocx.infcx);
            let @cause=ObligationCause.dummy<@t>();
            let @list=PredicateObligations.new<@t>();
            let normalized_term=@ocx.traits.@method(
                @sel,
                param_env,
                @goal,
                @cause,
                0,
                @list,
            );
            @ocx.register_obligations(new SliceIter(@list));`);
      if(projection)inner+="\n"+notes(12,"let",a.errors[0])+print(a,`            let @errors=@ocx.try_evaluate_obligations();
            if(!@errors.no_errors()){`)+"\n"+notes(16,"if","!",a.cx[0])+print(a,`                if(!@cx.sess.opts.actually_rustdoc){
                    for(let @error of @errors.as_slice()){
                        if(@error.tag==="Cycle"&&"data" in @error){
                            let @cycle=@error.data;
                            @ocx.infcx.err_ctxt().report_overflow_obligation_cycle(@cycle);
                        }
                    }
                }
                return Err(NoSolution);
            }`);
    }
    return prefix+"\n"+inner+"\n"+notes(12,"Ok","(")+`            return Ok({normalized_term})
        }}),
    )
}`;
  });
  need(!bindings.size,"missing alias query");
  return [pre,"",registration,"",check,"",...lines.flatMap(v=>[v,""]),notes(0)].join("\n").trimEnd()+"\n";
}
