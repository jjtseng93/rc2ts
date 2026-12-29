import {read} from "./choice-head";
import {distinct} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {layoutChecks} from "./layout-checks";
import type {ResolveUse} from "./use";
import {visitorSource} from "./visitor-source";

// Layout-query validators that check register arguments and return slots.
function grammar(t:Row){
  return {a:read(t,`pub(crate) fn @validate_cmse_abi<'tcx>(
    @tcx: TyCtxt<'tcx>,
    @dcx: DiagCtxtHandle<'_>,
    @hir_id: HirId,
    abi: ExternAbi,
    fn_sig: ty::PolyFnSig<'tcx>,
) {
    let @fn_decl = match abi {
        ExternAbi::CmseNonSecureCall => match @tcx.hir_node(@hir_id) {
            hir::Node::Ty(hir::Ty { kind: hir::TyKind::FnPtr(@fn_ptr_ty), .. }) => @fn_ptr_ty.decl,
            _ => {
                let span = match @tcx.parent_hir_node(@hir_id) {
                    hir::Node::Item(hir::Item {
                        kind: hir::ItemKind::ForeignMod { .. },
                        span,
                        ..
                    }) => *span,
                    _ => @tcx.hir_span(@hir_id),
                };
                struct_span_code_err!(
                    @dcx,
                    span,
                    E0781,
                    "the \`\\"cmse-nonsecure-call\\"\` ABI is only allowed on function pointers"
                )
                .emit();
                return;
            }
        },
        ExternAbi::CmseNonSecureEntry => {
            let Some(hir::FnSig { decl, .. }) = @tcx.hir_node(@hir_id).fn_sig() else {
                return;
            };
            if decl.c_variadic() {
                return;
            }
            decl
        }
        _ => return,
    };
    if let Err((span, @layout_err)) = @is_valid_cmse_inputs(@tcx, @dcx, fn_sig, @fn_decl, abi) {
        if @should_emit_layout_error(abi, @layout_err) {
            @dcx.emit_err(diagnostics::CmseGeneric { span, abi });
        }
    }
    if let Err(@layout_err) = @is_valid_cmse_output(@tcx, @dcx, fn_sig, @fn_decl, abi) {
        if @should_emit_layout_error(abi, @layout_err) {
            @dcx.emit_err(diagnostics::CmseGeneric { span: @fn_decl.output.span(), abi });
        }
    }
}
fn @is_valid_cmse_inputs<'tcx>(
    @tcx: TyCtxt<'tcx>,
    @dcx: DiagCtxtHandle<'_>,
    fn_sig: ty::PolyFnSig<'tcx>,
    @fn_decl: &hir::FnDecl<'tcx>,
    abi: ExternAbi,
) -> Result<(), (Span, &'tcx LayoutError<'tcx>)> {
    let mut @accum = 0u64;
    let mut @excess_argument_spans = Vec::new();
    let fn_sig = @tcx.instantiate_bound_regions_with_erased(fn_sig);
    let fn_sig = @tcx.erase_and_anonymize_regions(fn_sig);
    for (ty, @hir_ty) in fn_sig.inputs().iter().zip(@fn_decl.inputs) {
        if ty.has_infer_types() {
            let err = LayoutError::Unknown(*ty);
            return Err((@hir_ty.span, @tcx.arena.alloc(err)));
        }
        let layout = @tcx
            .layout_of(ty::TypingEnv::fully_monomorphized().as_query_input(*ty))
            .map_err(|e| (@hir_ty.span, e))?;
        let align = layout.layout.align().bytes();
        let size = layout.layout.size().bytes();
        @accum += size;
        @accum = @accum.next_multiple_of(Ord::max(4, align));
        if @accum > 16 {
            @excess_argument_spans.push(@hir_ty.span);
        }
    }
    if !@excess_argument_spans.is_empty() {
        @dcx.emit_err(diagnostics::CmseInputsStackSpill { spans: @excess_argument_spans, abi });
    }
    Ok(())
}
fn @is_valid_cmse_output<'tcx>(
    @tcx: TyCtxt<'tcx>,
    @dcx: DiagCtxtHandle<'_>,
    fn_sig: ty::PolyFnSig<'tcx>,
    @fn_decl: &hir::FnDecl<'tcx>,
    abi: ExternAbi,
) -> Result<(), &'tcx LayoutError<'tcx>> {
    let fn_sig = @tcx.instantiate_bound_regions_with_erased(fn_sig);
    let fn_sig = @tcx.erase_and_anonymize_regions(fn_sig);
    let @return_type = fn_sig.output();
    if abi == ExternAbi::CmseNonSecureEntry && @return_type.has_opaque_types() {
        @dcx.emit_err(diagnostics::CmseImplTrait { span: @fn_decl.output.span(), abi });
        return Ok(());
    }
    if @return_type.has_infer_types() {
        let err = LayoutError::Unknown(@return_type);
        return Err(@tcx.arena.alloc(err));
    }
    let typing_env = ty::TypingEnv::fully_monomorphized();
    let layout = @tcx.layout_of(typing_env.as_query_input(@return_type))?;
    let @layout_cx = LayoutCx::new(@tcx, typing_env);
    if !@is_valid_cmse_output_layout(@layout_cx, layout) {
        @dcx.emit_err(diagnostics::CmseOutputStackSpill { span: @fn_decl.output.span(), abi });
    }
    Ok(())
}
fn @is_valid_cmse_output_layout<'tcx>(cx: LayoutCx<'tcx>, layout: TyAndLayout<'tcx>) -> bool {
    let size = layout.layout.size().bytes();
    if size <= 4 {
        return true;
    } else if size != 8 {
        return false;
    }
    matches!(
        layout.peel_transparent_wrappers_from_non_1zst(&cx).ty.kind(),
        ty::Int(ty::IntTy::I64) | ty::Uint(ty::UintTy::U64) | ty::Float(ty::FloatTy::F64)
    )
}
fn @should_emit_layout_error<'tcx>(abi: ExternAbi, @layout_err: &'tcx LayoutError<'tcx>) -> bool {
    use LayoutError::*;
    match @layout_err {
        TooGeneric(ty) => {
            match abi {
                ExternAbi::CmseNonSecureCall => {
                    !ty.has_opaque_types()
                }
                ExternAbi::CmseNonSecureEntry => true,
                _ => bug!("invalid ABI: {abi}"),
            }
        }
        Unknown(..)
        | SizeOverflow(..)
        | InvalidSimd { .. }
        | NormalizationFailure(..)
        | ReferencesError(..) => {
            false
        }
    }
}`)};
}

export function layoutLimits(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!["LayoutCx","layout_of","next_multiple_of","has_opaque_types","ExternAbi","c_variadic"].every(t=>tokens.includes(t)))return;
  const {a,d,notes,emit}=visitorSource(tokens,grammar),ctx=resolve.recordIndex();
  distinct([...Object.values(a).map(x=>x[0]),"ty","LayoutError","Ord","LayoutCx","TyCtxt","abi","fn_sig","decl","span","err",
    "node","parent","sig","bound","input","layout","result","align","size","k","cx","typing_env","bug","constructor"]);
  const inputs=layoutChecks(ctx,d);
  return emit`${notes(0,"use")}import {ExternAbi,DiagCtxtHandle,E0781,struct_span_code_err,hir,HirId,type LayoutCx as LayoutCtxt,LayoutError,TyAndLayout,ty,TyCtxt,TypeVisitableExt,Span,bug,diagnostics,Ord,next_multiple_of} from "${inputs}"

class LayoutCalculator{static new<Cx>(cx:Cx){return {cx}}}
class LayoutCx{static new(@tcx:TyCtxt,typing_env:ty.TypingEnv){return {calc:LayoutCalculator.new(@tcx),typing_env}}}

${notes(0,"pub","(")}export function @validate_cmse_abi(@tcx:TyCtxt,@dcx:DiagCtxtHandle,@hir_id:HirId,abi:ExternAbi,fn_sig:ty.PolyFnSig){
    let @fn_decl:hir.FnDecl
    switch(abi){
        case ExternAbi.CmseNonSecureCall:{
            const node=@tcx.hir_node(@hir_id)
            if(node.tag===hir.Node.Ty&&node.ty.kind.tag===hir.TyKind.FnPtr){
                const @fn_ptr_ty=node.ty.kind.ptr
                @fn_decl=@fn_ptr_ty.decl
            }else{
                const parent=@tcx.parent_hir_node(@hir_id)
                const span=parent.tag===hir.Node.Item&&parent.item.kind===hir.ItemKind.ForeignMod?parent.item.span:@tcx.hir_span(@hir_id)
                struct_span_code_err(@dcx,span,E0781,"the \`\\"cmse-nonsecure-call\\"\` ABI is only allowed on function pointers").emit()
                return
            }
            break
        }
        case ExternAbi.CmseNonSecureEntry:{
            const sig=@tcx.hir_node(@hir_id).fn_sig()
${notes(12,"else","{","return")}            if(!sig)return
            const {decl}=sig
${notes(12,"if","decl")}            if(decl.c_variadic())return
            @fn_decl=decl
            break
        }
        default:return
    }
    const err=@is_valid_cmse_inputs(@tcx,@dcx,fn_sig,@fn_decl,abi)
    if(err){
        const {span,layout_err:@layout_err}=err
        if(@should_emit_layout_error(abi,@layout_err)){
            @dcx.emit_err(diagnostics.CmseGeneric({span,abi}))
        }
    }
    const @layout_err=@is_valid_cmse_output(@tcx,@dcx,fn_sig,@fn_decl,abi)
    if(@layout_err){
        if(@should_emit_layout_error(abi,@layout_err)){
            @dcx.emit_err(diagnostics.CmseGeneric({span:@fn_decl.output.span(),abi}))
        }
    }
}

${notes(0,"fn","is_valid_cmse_inputs")}function @is_valid_cmse_inputs(@tcx:TyCtxt,@dcx:DiagCtxtHandle,fn_sig:ty.PolyFnSig,@fn_decl:hir.FnDecl,abi:ExternAbi){
    let @accum=0n
    const @excess_argument_spans:Span[]=[]
${notes(4,"let","fn_sig")}    const bound=@tcx.instantiate_bound_regions_with_erased(fn_sig)
    const sig=@tcx.erase_and_anonymize_regions(bound)
    for(const {ty:input,hir_ty:@hir_ty} of sig.inputs().iter().zip(@fn_decl.inputs)){
        if(input.has_infer_types()){
            const err=LayoutError.Unknown(input)
            return {span:@hir_ty.span,layout_err:@tcx.arena.alloc(err)}
        }
        const result=@tcx.layout_of(ty.TypingEnv.as_query_input(ty.TypingEnv.fully_monomorphized(),input))
        if(result.err)return {span:@hir_ty.span,layout_err:result.err}
        const layout=result.value
        const align=layout.layout.align().bytes()
        const size=layout.layout.size().bytes()
        @accum+=size
        @accum=next_multiple_of(@accum,Ord.max(4n,align))
${notes(8,"if","accum")}        if(@accum>16n){
            @excess_argument_spans.push(@hir_ty.span)
        }
    }
    if(@excess_argument_spans.length){
${notes(8,"dcx",".","emit_err")}        @dcx.emit_err(diagnostics.CmseInputsStackSpill({spans:@excess_argument_spans,abi}))
    }
    return null
}

${notes(0,"fn","is_valid_cmse_output")}function @is_valid_cmse_output(@tcx:TyCtxt,@dcx:DiagCtxtHandle,fn_sig:ty.PolyFnSig,@fn_decl:hir.FnDecl,abi:ExternAbi){
${notes(4,"let","fn_sig")}    const bound=@tcx.instantiate_bound_regions_with_erased(fn_sig)
    const sig=@tcx.erase_and_anonymize_regions(bound)
    const @return_type=sig.output()
${notes(4,"if","abi")}    if(abi===ExternAbi.CmseNonSecureEntry&&@return_type.has_opaque_types()){
        @dcx.emit_err(diagnostics.CmseImplTrait({span:@fn_decl.output.span(),abi}))
        return null
    }
    if(@return_type.has_infer_types()){
        const err=LayoutError.Unknown(@return_type)
        return @tcx.arena.alloc(err)
    }
    const typing_env=ty.TypingEnv.fully_monomorphized()
    const result=@tcx.layout_of(ty.TypingEnv.as_query_input(typing_env,@return_type))
    if(result.err)return result.err
    const layout=result.value
    const @layout_cx=LayoutCx.new(@tcx,typing_env)
    if(!@is_valid_cmse_output_layout(@layout_cx,layout)){
        @dcx.emit_err(diagnostics.CmseOutputStackSpill({span:@fn_decl.output.span(),abi}))
    }
    return null
}

${notes(0,"fn","is_valid_cmse_output_layout")}function @is_valid_cmse_output_layout(cx:LayoutCtxt,layout:TyAndLayout):boolean{
    const size=layout.layout.size().bytes()
    if(size<=4n){
        return true
    }else if(size!==8n){
        return false
    }
${notes(4,"matches","!")}    const k=layout.peel_transparent_wrappers_from_non_1zst(cx).ty.kind()
    return k.tag===ty.Int&&k.value===ty.IntTy.I64||k.tag===ty.Uint&&k.value===ty.UintTy.U64||k.tag===ty.Float&&k.value===ty.FloatTy.F64
}

${notes(0,"fn","should_emit_layout_error")}function @should_emit_layout_error(abi:ExternAbi,@layout_err:LayoutError):boolean{
    switch(@layout_err.tag){
        case LayoutError.TooGeneric:{
            const {ty}=@layout_err
            switch(abi){
${notes(16,"!","ty")}                case ExternAbi.CmseNonSecureCall:return !ty.has_opaque_types()
                case ExternAbi.CmseNonSecureEntry:return true
                default:return bug("invalid ABI: "+abi)
            }
        }
        case LayoutError.UnknownTag:
        case LayoutError.SizeOverflow:
        case LayoutError.InvalidSimd:
        case LayoutError.NormalizationFailure:
        case LayoutError.ReferencesError:
${notes(12,"false")}            return false
    }
}
${notes(0)}`;
}
