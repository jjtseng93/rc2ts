import {candidateInputs} from "./candidate-inputs";
import {read} from "./choice-head";
import {sections,distinct} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {verifyEvent} from "./linked-schema";
import {stringToken} from "./record-code";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import {sameImports} from "./use-groups";
import {visitorSource} from "./visitor-source";

export function candidateQueries(tokens:Row,get:()=>RecordIndex){
  const {imports,items}=sections(tokens);
  if(items.length!==1||!sameImports(imports,`use rustc_infer::infer::TyCtxtInferExt;
use rustc_middle::traits::CodegenObligationError;
use rustc_middle::ty::{self, PseudoCanonicalInput, TyCtxt, TypeVisitableExt};
use rustc_span::bug;
use rustc_trait_selection::error_reporting::InferCtxtErrorExt;
use rustc_trait_selection::traits::{
    FulfillmentErrorCode, ImplSource, Obligation, ObligationCause, ObligationCtxt,
    SelectionContext, SelectionError,
};
use tracing::debug;`))return;
  const {a,notes,emit}=visitorSource(tokens,body=>({a:read(body,`pub(crate) fn @codegen_select_candidate<'@l>(
  @tcx: TyCtxt<'@l>,
  @key: PseudoCanonicalInput<'@l, ty::TraitRef<'@l>>,
) -> Result<&'@l ImplSource<'@l, ()>, CodegenObligationError> {
  let PseudoCanonicalInput { typing_env, value: @trait_ref } = @key;
  @tcx.debug_assert_fully_normalized(typing_env, @trait_ref);
  let (@infcx, @param_env) = @tcx.infer_ctxt().ignoring_regions().build_with_typing_env(typing_env);
  let mut @selcx = SelectionContext::new(&@infcx);
  let @obligation_cause = ObligationCause::dummy();
  let @obligation = Obligation::new(@tcx, @obligation_cause, @param_env, @trait_ref);
  let @selection = match @selcx.select(&@obligation) {
    Ok(Some(@selection)) => @selection,
    Ok(None) => return Err(CodegenObligationError::Ambiguity),
    Err(SelectionError::Unimplemented) => return Err(CodegenObligationError::Unimplemented),
    Err(@e) => {
      bug!(@@problem, @e, @trait_ref)
    }
  };
  debug!(?@selection);
  let @ocx = ObligationCtxt::new_with_diagnostics(&@infcx);
  let @impl_source = @selection.map(|@child| {
    @ocx.register_obligation(@child);
  });
  let @impl_span = match &@impl_source {
    ImplSource::UserDefined(@source) => Some(@tcx.def_span(@source.impl_def_id)),
    _ => None,
  };
  let @errors = @ocx.evaluate_obligations_error_on_ambiguity();
  if !@errors.no_errors() {
    for mut @err in @errors {
      match @err.code {
        FulfillmentErrorCode::Ambiguity { overflow: Some(@suggest_increasing_limit) } => {
          if @err.obligation.cause.span.is_dummy() {
            if let Some(@span) = @impl_span {
              @err.obligation.cause.span = @span;
            }
          }
          @infcx
            .err_ctxt()
            .report_overflow_obligation(&@err.obligation, @suggest_increasing_limit);
        }
        FulfillmentErrorCode::Cycle(@cycle) => {
          @infcx.err_ctxt().report_overflow_obligation_cycle(&@cycle);
        }
        _ => {}
      }
    }
    return Err(CodegenObligationError::Unimplemented);
  }
  let @impl_source = @infcx.deeply_resolve_ignoring_regions(@impl_source);
  let @impl_source = @tcx.erase_and_anonymize_regions(@impl_source);
  if @impl_source.has_non_region_infer() {
    let @guar = match @impl_source {
      ImplSource::UserDefined(@impl_) => @tcx.dcx().span_delayed_bug(
        @tcx.def_span(@impl_.impl_def_id),
        @@delayed,
      ),
      _ => unreachable!(),
    };
    return Err(CodegenObligationError::UnconstrainedParam(@guar));
  }
  Ok(&*@tcx.arena.alloc(@impl_source))
}`)}));
  const names=(keys:string)=>keys.split(" ").map(k=>a[k][0]);
  const reserved=["code","typing_env","ImplSource","Obligation","ObligationCause","CodegenObligationError","Ok","Err","debug","bug","unreachable","map"];
  const base=[...reserved,...names("tcx key trait_ref infcx param_env selcx obligation_cause obligation selection ocx impl_source impl_span errors")];
  distinct([...base,...names("err suggest_increasing_limit span")]);
  distinct([...base,...names("err cycle")]);
  distinct([...base,...names("guar impl_")]);
  distinct([...reserved,...names("tcx e trait_ref")]);
  distinct(names("ocx child"));
  const ctx=get();
  verifyEvent(ctx.scope,"debug",["?",...a.selection]);
  const problem=stringToken(a.problem[0]),delayed=stringToken(a.delayed[0]);
  need(problem!==undefined&&/^[^{}]*\{:\?\}[^{}]*\{:\?\}[^{}]*$/.test(problem)&&delayed!==undefined,"candidate diagnostic");
  const api=candidateInputs(ctx,a.codegen_select_candidate[0]);
  return notes(0,"use")+`import {TyCtxtInferExt,CodegenObligationError,ty,PseudoCanonicalInput,TyCtxt,TypeVisitableExt,bug,
    InferCtxtErrorExt,FulfillmentErrorCode,Obligation,ObligationCause,ObligationCtxt,
    SelectionContext,SelectionError,debug,Result,Ok,Err,unreachable,ImplSource,map} from "${api}";

`+notes(0,"pub")+emit`export function @codegen_select_candidate<@l>(
    @tcx:TyCtxt<@l>,
    @key:PseudoCanonicalInput<@l,ty.TraitRef<@l>>,
):Result<ImplSource<@l,void>,CodegenObligationError>{
    let {typing_env,value:@trait_ref}=@key;
${notes(4,"tcx",".","debug_assert_fully_normalized")}    @tcx.debug_assert_fully_normalized(typing_env,@trait_ref);

${notes(4,"let","(","infcx")}    let {infcx${a.infcx[0]==="infcx"?"":":"+a.infcx[0]},param_env${a.param_env[0]==="param_env"?"":":"+a.param_env[0]}}=@tcx.infer_ctxt().ignoring_regions().build_with_typing_env(typing_env);
    let @selcx=@infcx.SelectionContext.new(@infcx);

    let @obligation_cause=ObligationCause.dummy<@l>();
    let @obligation=Obligation.new(@tcx,@obligation_cause,@param_env,@trait_ref,@tcx.from_trait_ref);

    const $selected=@selcx.select(@obligation);
    if(!$selected.ok){
        let @e=$selected.error;
        if(@e.kind==="Unimplemented")return Err(CodegenObligationError.Unimplemented);
        bug(${JSON.stringify(problem)},@e,@trait_ref)
    }
    let @selection=$selected.value;
    if(@selection===null)return Err(CodegenObligationError.Ambiguity);

    debug({@selection:"?"},"")?.(@selection);

${notes(4,"let","ocx")}    let @ocx=@infcx.ObligationCtxt.new_with_diagnostics(@infcx);
    let @impl_source=map(@selection,@child=>{
        @ocx.register_obligation(@child);
    });

    let @impl_span=@impl_source.tag==="UserDefined"
        ? @tcx.def_span(@impl_source.nested.impl_def_id)
        : null;

${notes(4,"let","errors")}    let @errors=@ocx.evaluate_obligations_error_on_ambiguity();
    if(!@errors.no_errors()){
${notes(8,"for","mut","err")}        for(let @err of @errors.as_slice()){
            const code=@err.code;
            if(code.kind==="Ambiguity"&&"overflow" in code){
                let @suggest_increasing_limit=code.overflow;
                if(@suggest_increasing_limit===null)continue;
                if(@tcx.Span.is_dummy(@err.obligation.cause.span)){
                    let @span=@impl_span;
                    if(@span!==null){
                        @err.obligation.cause.span=@span;
                    }
                }
                @infcx.err_ctxt()
                    .report_overflow_obligation(@err.obligation,@suggest_increasing_limit);
            }else if(code.kind==="Cycle"&&"data" in code){
                let @cycle=code.data;
                @infcx.err_ctxt().report_overflow_obligation_cycle(@cycle);
            }
        }
        return Err(CodegenObligationError.Unimplemented);
    }

    @impl_source=@infcx.deeply_resolve_ignoring_regions(@impl_source);
    let $resolved=@tcx.erase_and_anonymize_regions(@impl_source);
    if($resolved.has_non_region_infer()){
${notes(8,"let","guar")}        if($resolved.tag!=="UserDefined")return unreachable();
        let @impl_=$resolved.nested;
        let @guar=@tcx.dcx().span_delayed_bug(
            @tcx.def_span(@impl_.impl_def_id),
            ${JSON.stringify(delayed)},
        );
        return Err(CodegenObligationError.UnconstrainedParam(@guar));
    }

    return Ok(@tcx.arena.alloc($resolved))
}
`+notes(0);
}
