import {read} from "./choice-head";
import {distinct} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {layoutReports} from "./layout-dumps";
import type {ResolveUse} from "./use";
import {visitorSource} from "./visitor-source";

// Resolve the shared well-formedness path before entering any layout
// query. Keep both fulfillment failure phases and the no-attribute exit.
function grammar(t:Row){
  return {a:read(t,`pub fn @test_layout(tcx: TyCtxt<'_>) {
    if !tcx.features().rustc_attrs() {
        return;
    }
    for @id in tcx.hir_crate_items(()).definitions() {
        if let Some(@kinds) = find_attr!(tcx, @id, RustcDumpLayout(@kinds) => @kinds) {
            if let DefKind::TyAlias | DefKind::Enum | DefKind::Struct | DefKind::Union =
                tcx.def_kind(@id)
            {
                @dump_layout_of(tcx, @id, @kinds);
            }
        }
    }
}
pub fn @ensure_wf<'tcx>(
    tcx: TyCtxt<'tcx>,
    typing_env: ty::TypingEnv<'tcx>,
    ty: Ty<'tcx>,
    @def_id: LocalDefId,
    span: Span,
) -> bool {
    let (@infcx, param_env) = tcx.infer_ctxt().build_with_typing_env(typing_env);
    let @ocx = traits::ObligationCtxt::new_with_diagnostics(&@infcx);
    let @pred = ty::ClauseKind::WellFormed(ty.into());
    let @obligation = traits::Obligation::new(
        tcx,
        traits::ObligationCause::new(
            span,
            @def_id,
            traits::ObligationCauseCode::WellFormed(traits::WellFormedLoc::Ty(@def_id)),
        ),
        param_env,
        @pred,
    );
    @ocx.register_obligation(@obligation);
    let errors = @ocx.evaluate_obligations_error_on_ambiguity();
    if let TraitErrors::HasErrors(errors) = errors {
        @infcx.err_ctxt().report_fulfillment_errors(errors);
        false
    } else {
        true
    }
}
fn @dump_layout_of(tcx: TyCtxt<'_>, @item_def_id: LocalDefId, @kinds: &[RustcDumpLayoutKind]) {
    let typing_env = ty::TypingEnv::codegen(tcx, @item_def_id);
    let ty = tcx.type_of(@item_def_id).instantiate_identity().skip_norm_wip();
    let span = tcx.def_span(@item_def_id.to_def_id());
    if !@ensure_wf(tcx, typing_env, ty, @item_def_id, span) {
        return;
    }
    match tcx.layout_of(typing_env.as_query_input(ty)) {
        Ok(@ty_layout) => {
            for kind in @kinds {
                let @message = match kind {
                    RustcDumpLayoutKind::Align => format!("align: {:?}", @ty_layout.align),
                    RustcDumpLayoutKind::BackendRepr => {
                        format!("backend_repr: {:?}", @ty_layout.backend_repr)
                    }
                    RustcDumpLayoutKind::Debug => {
                        let normalized_ty =
                            tcx.normalize_erasing_regions(typing_env, Unnormalized::new_wip(ty));
                        format!("layout_of({normalized_ty}) = {:#?}", *@ty_layout)
                    }
                    RustcDumpLayoutKind::HomogenousAggregate => {
                        let data =
                            @ty_layout.homogeneous_aggregate(&@UnwrapLayoutCx { tcx, typing_env });
                        format!("homogeneous_aggregate: {data:?}")
                    }
                    RustcDumpLayoutKind::LargestNiche => {
                        format!("largest_niche: {:?}", @ty_layout.largest_niche)
                    }
                    RustcDumpLayoutKind::Size => format!("size: {:?}", @ty_layout.size),
                };
                tcx.dcx().span_err(span, @message);
            }
        }
        Err(@layout_error) => {
            tcx.dcx().span_err(span, @layout_error.to_string());
        }
    }
}
struct @UnwrapLayoutCx<'tcx> {
    tcx: TyCtxt<'tcx>,
    typing_env: ty::TypingEnv<'tcx>,
}
impl<'tcx> LayoutOfHelpers<'tcx> for @UnwrapLayoutCx<'tcx> {
    fn handle_layout_err(&self, err: LayoutError<'tcx>, span: Span, ty: Ty<'tcx>) -> ! {
        span_bug!(
            span,
            "\`#[rustc_dump_layout(..)]\` test resulted in \`layout_of({ty}) = Err({err})\`",
        );
    }
}
impl<'tcx> HasTyCtxt<'tcx> for @UnwrapLayoutCx<'tcx> {
    fn tcx(&self) -> TyCtxt<'tcx> {
        self.tcx
    }
}
impl<'tcx> HasTypingEnv<'tcx> for @UnwrapLayoutCx<'tcx> {
    fn typing_env(&self) -> ty::TypingEnv<'tcx> {
        self.typing_env
    }
}
impl<'tcx> HasDataLayout for @UnwrapLayoutCx<'tcx> {
    fn data_layout(&self) -> &TargetDataLayout {
        self.tcx.data_layout()
    }
}`)};
}

export function layoutDump(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!["LayoutOfHelpers","layout_of","ObligationCtxt","find_attr","WellFormed"].every(x=>tokens.includes(x)))return;
  const {a,d,notes,emit}=visitorSource(tokens,grammar),ctx=resolve.recordIndex();
  distinct([...Object.values(a).map(v=>v[0]),"tcx","ty","ty_","span","typing_env","param_env","result","kind","errors","data","normalized_ty",
    "HasDataLayout","TargetDataLayout","RustcDumpLayoutKind","find_attr","DefKind","LocalDefId","HasTyCtxt","HasTypingEnv","LayoutError","LayoutOfHelpers",
    "Ty","TyCtxt","WfContext","Unnormalized","Span","span_bug","InferCtxtErrorExt","TyCtxtInferExt","traits","TraitErrors","format","Predicate","RustcDumpLayout"]);
  const inputs=layoutReports(ctx,d);
  return emit`${notes(0,"use")}import {HasDataLayout,TargetDataLayout,RustcDumpLayoutKind,find_attr,RustcDumpLayout,DefKind,LocalDefId,HasTyCtxt,HasTypingEnv,LayoutError,LayoutOfHelpers,ty,Ty,TyCtxt,WfContext,Unnormalized,Span,span_bug,InferCtxtErrorExt,TyCtxtInferExt,traits,TraitErrors,format,Predicate} from "${inputs}"

${notes(0,"pub","fn","test_layout")}export function @test_layout(tcx:TyCtxt){
${notes(4,"return",";")}    if(!tcx.features().rustc_attrs())return
    for(const @id of tcx.hir_crate_items().definitions()){
        const @kinds=find_attr(tcx,@id,RustcDumpLayout)
        if(@kinds){
${notes(12,"if","let","DefKind")}            switch(tcx.def_kind(@id)){
                case DefKind.TyAlias:case DefKind.Enum:case DefKind.Struct:case DefKind.Union:
                    @dump_layout_of(tcx,@id,@kinds)
            }
        }
    }
}

${notes(0,"fn","ensure_wf")}export function @ensure_wf(tcx:WfContext,typing_env:ty.TypingEnv,ty_:Ty,@def_id:LocalDefId,span:Span):boolean{
    const {infcx:@infcx,param_env}=tcx.infer_ctxt().build_with_typing_env(typing_env)
    const @ocx=traits.ObligationCtxt.new_with_diagnostics(@infcx)
    const @pred=ty.ClauseKind.WellFormed(ty_.into())
    const @obligation=traits.Obligation.new(
        tcx,
        traits.ObligationCause.new(
            span,
            @def_id,
            traits.ObligationCauseCode.WellFormed(traits.WellFormedLoc.Ty(@def_id))
        ),
        param_env,
        @pred,
        Predicate
    )
    @ocx.register_obligation(@obligation)
    const errors=@ocx.evaluate_obligations_error_on_ambiguity()
    if(errors.errors){
        @infcx.err_ctxt().report_fulfillment_errors(errors.errors)
        return false
    }else{
${notes(8,"true")}        return true
    }
}

${notes(0,"fn","dump_layout_of")}function @dump_layout_of(tcx:TyCtxt,@item_def_id:LocalDefId,@kinds:readonly RustcDumpLayoutKind[]){
    const typing_env=ty.TypingEnv.codegen(tcx,@item_def_id)
    const ty_=tcx.type_of(@item_def_id).instantiate_identity().skip_norm_wip()
    const span=tcx.def_span(@item_def_id.to_def_id())
    if(!@ensure_wf(tcx,typing_env,ty_,@item_def_id,span))return
    const result=tcx.layout_of(ty.TypingEnv.as_query_input(typing_env,ty_))
    if(result.ok){
        const @ty_layout=result.value
        for(const kind of @kinds){
            let @message:string
            switch(kind){
                case RustcDumpLayoutKind.Align:@message=format("align: {:?}",@ty_layout.align);break
                case RustcDumpLayoutKind.BackendRepr:@message=format("backend_repr: {:?}",@ty_layout.backend_repr);break
                case RustcDumpLayoutKind.Debug:{
                    const normalized_ty=tcx.normalize_erasing_regions(typing_env,Unnormalized.new_wip(ty_))
${notes(20,"format","!","(","\"layout_of({normalized_ty}) = {:#?}\"")}                    @message=format("layout_of({normalized_ty}) = {:#?}",@ty_layout.debug(true),normalized_ty)
                    break
                }
                case RustcDumpLayoutKind.HomogenousAggregate:{
                    const data=@ty_layout.homogeneous_aggregate(new @UnwrapLayoutCx({tcx,typing_env}))
                    @message=format("homogeneous_aggregate: {data:?}",data)
                    break
                }
                case RustcDumpLayoutKind.LargestNiche:@message=format("largest_niche: {:?}",@ty_layout.largest_niche);break
                case RustcDumpLayoutKind.Size:@message=format("size: {:?}",@ty_layout.size);break
            }
            tcx.dcx().span_err(span,@message)
        }
    }else{
        const @layout_error=result.err
        tcx.dcx().span_err(span,@layout_error.to_string())
    }
}

${notes(0,"struct","UnwrapLayoutCx")}class @UnwrapLayoutCx implements LayoutOfHelpers,HasTyCtxt,HasTypingEnv,HasDataLayout{
    constructor(private self:{tcx:TyCtxt,typing_env:ty.TypingEnv}){}
    handle_layout_err(err:LayoutError,span:Span,ty:Ty):never{
        return span_bug(span,"\`#[rustc_dump_layout(..)]\` test resulted in \`layout_of({ty}) = Err({err})\`",ty,err)
    }
    tcx():TyCtxt{return this.self.tcx}
    typing_env():ty.TypingEnv{return this.self.typing_env}
    data_layout():TargetDataLayout{return this.self.tcx.data_layout()}
}
${notes(0)}`;
}
