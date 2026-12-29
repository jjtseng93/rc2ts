import {read} from "./choice-head";
import type {Row} from "./item-syntax";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import {visitorSource} from "./visitor-source";
import {ffiInputs} from "./ffi-inputs";

function parse(row:Row){
  const a=read(row,`
fn has_ffi_unwind_calls(tcx: TyCtxt<'_>, local_def_id: LocalDefId) -> bool {
    debug!(@@log);
    let def_id = local_def_id.to_def_id();
    let kind = tcx.def_kind(def_id);
    if !kind.is_fn_like() {
        return false;
    }
    let @body_ty = tcx.type_of(def_id).skip_binder();
    let @body_abi = match @body_ty.kind() {
        ty::FnDef(..) => @body_ty.fn_sig_abi(tcx),
        ty::Closure(..) => ExternAbi::RustCall,
        ty::CoroutineClosure(..) => ExternAbi::RustCall,
        ty::Coroutine(..) => ExternAbi::Rust,
        ty::Error(_) => return false,
        _ => span_bug!(tcx.def_span(def_id), @@body_msg, @body_ty),
    };
    let @body_can_unwind = layout::fn_can_unwind(tcx, Some(def_id), @body_abi);
    if !@body_can_unwind {
        return false;
    }
    if tcx.is_intrinsic_that_must_be_overridden(def_id) {
        return false;
    }
    let body = &*tcx.mir_built(local_def_id).borrow();
    let mut @tainted = false;
    for @block in body.basic_blocks.iter() {
        if @block.is_cleanup {
            continue;
        }
        let terminator = &@block.terminator;
        if let TerminatorKind::InlineAsm { options, .. } = &terminator.kind {
            if options.contains(InlineAsmOptions::MAY_UNWIND) {
                let lint_root = body.source_scopes[terminator.source_info.scope]
                    .local_data
                    .as_ref()
                    .unwrap_crate_local()
                    .lint_root;
                let span = terminator.source_info.span;
                tcx.emit_node_span_lint(
                    @FFI_UNWIND_CALLS,
                    lint_root,
                    span,
                    diagnostics::@AsmUnwindCall { span },
                );
                @tainted = true;
            }
            continue;
        }
        let TerminatorKind::Call { func, .. } = &terminator.kind else { continue };
        let ty = func.ty(body, tcx);
        let abi = ty.fn_sig_abi(tcx);
        if abi.is_rustic_abi() {
            continue;
        }
        let @fn_def_id = match ty.kind() {
            ty::FnPtr(..) => None,
            ty::FnDef(def_id, _) => {
                if !tcx.is_foreign_item(def_id) {
                    continue;
                }
                Some(def_id)
            }
            _ => bug!(@@call_msg, ty),
        };
        if layout::fn_can_unwind(tcx, @fn_def_id, abi) {
            let lint_root = body.source_scopes[terminator.source_info.scope]
                .local_data
                .as_ref()
                .unwrap_crate_local()
                .lint_root;
            let span = terminator.source_info.span;
            let @foreign = @fn_def_id.is_some();
            tcx.emit_node_span_lint(
                @FFI_UNWIND_CALLS,
                lint_root,
                span,
                diagnostics::@FfiUnwindCall { span, @foreign },
            );
            @tainted = true;
        }
    }
    @tainted
}
fn required_panic_strategy(tcx: TyCtxt<'_>, _: LocalCrate) -> Option<PanicStrategy> {
    let @local_strategy = tcx.sess.panic_strategy();
    if tcx.is_panic_runtime(LOCAL_CRATE) {
        return Some(@local_strategy);
    }
    match @local_strategy {
        PanicStrategy::Abort | PanicStrategy::ImmediateAbort => return Some(@local_strategy),
        _ => {}
    }
    for def_id in tcx.hir_body_owners() {
        if tcx.has_ffi_unwind_calls(def_id) {
            return Some(PanicStrategy::Unwind);
        }
    }
    None
}
pub(crate) fn @provide(providers: &mut Providers) {
    *providers = Providers { has_ffi_unwind_calls, required_panic_strategy, ..*providers };
}
`);
  for(const msg of [a.body_msg,a.call_msg])need(/^"[^"\\{}]*\{:\?\}[^"\\{}]*"$/.test(msg[0]),"unwind diagnostic");
  need(/^"[^"\\{}]*\{local_def_id:\?\}[^"\\{}]*"$/.test(a.log[0]),"unwind trace");
  const reserved=new Set("tcx ty body def_id kind func abi options lint_root span callee terminator providers diagnostics layout local_def_id Some None debug bug span_bug PanicStrategy ExternAbi LocalDefId TyCtxt LocalCrate Providers InlineAsmOptions LOCAL_CRATE Option TerminatorKind has_ffi_unwind_calls required_panic_strategy Object".split(" "));
  for(const key of ["body_ty","body_abi","body_can_unwind","tainted","block","fn_def_id","foreign","local_strategy","FFI_UNWIND_CALLS","provide"]){
    const name=typeName(a[key][0]);
    need(!reserved.has(name),"shadowed query binding");
    reserved.add(name);
  }
  return {a};
}

export function ffiQueries(tokens:Row,get:()=>RecordIndex){
  if(!["fn_can_unwind","mir_built","is_rustic_abi","emit_node_span_lint","Providers"].every(t=>tokens.includes(t)))return;
  const {a,d,notes,emit}=visitorSource(tokens,parse);
  const api=ffiInputs(get(),d,a);
  return notes(0,"use")+emit`import {ExternAbi,InlineAsmOptions,LOCAL_CRATE,LocalDefId,@FFI_UNWIND_CALLS,TerminatorKind,LocalCrate,Providers,ty,TyCtxt,layout,bug,span_bug,PanicStrategy,debug,diagnostics,Option,None,Some} from "${api}";

${notes(0,"fn")}function has_ffi_unwind_calls(tcx:TyCtxt,local_def_id:LocalDefId){
    debug(${a.log[0]})?.([local_def_id]);

${notes(4,"let","def_id")}    let def_id=local_def_id.to_def_id();
    let kind=tcx.def_kind(def_id);
    if(!kind.is_fn_like()){
        return false;
    }

    let @body_ty=tcx.type_of(def_id).skip_binder();
    let @body_abi;
    switch(@body_ty.kind().tag){
        case ty.FnDef:@body_abi=@body_ty.fn_sig_abi(tcx);break;
        case ty.Closure:@body_abi=ExternAbi.RustCall;break;
        case ty.CoroutineClosure:@body_abi=ExternAbi.RustCall;break;
        case ty.Coroutine:@body_abi=ExternAbi.Rust;break;
        case ty.Error:return false;
        default:span_bug(tcx.def_span(def_id),${a.body_msg[0]},@body_ty.debug());
    }
    let @body_can_unwind=layout.fn_can_unwind(tcx,Some(def_id),@body_abi);
${notes(4,"if","!","body_can_unwind")}    if(!@body_can_unwind){
        return false;
    }
${notes(4,"if","tcx")}    if(tcx.is_intrinsic_that_must_be_overridden(def_id)){
        return false;
    }

    using body=tcx.mir_built(local_def_id).borrow();
    let @tainted=false;
    for(let @block of body.basic_blocks.iter()){
        if(@block.is_cleanup){
            continue;
        }
        let terminator=@block.terminator;
        if(terminator.kind.tag===TerminatorKind.InlineAsm){
            let {options}=terminator.kind;
            if(options.contains(InlineAsmOptions.MAY_UNWIND)){
${notes(16,"let","lint_root")}                let lint_root=body.source_scopes.at(terminator.source_info.scope)
                    .local_data.as_ref().unwrap_crate_local().lint_root;
                let span=terminator.source_info.span;
                tcx.emit_node_span_lint(
                    @FFI_UNWIND_CALLS,
                    lint_root,
                    span,
                    diagnostics.@AsmUnwindCall({span}),
                );
                @tainted=true;
            }
            continue;
        }
        if(terminator.kind.tag!==TerminatorKind.Call)continue;
        let {func}=terminator.kind;
        let ty=func.ty(body,tcx);
        let abi=ty.fn_sig_abi(tcx);

${notes(8,"if","abi")}        if(abi.is_rustic_abi()){
            continue;
        }
        let @fn_def_id;
        let callee=ty.kind();
        switch(callee.tag){
            case "FnPtr":@fn_def_id=None;break;
            case "FnDef":{
                let {def_id}=callee;
${notes(16,"if","!","tcx")}                if(!tcx.is_foreign_item(def_id)){
                    continue;
                }
                @fn_def_id=Some(def_id);
                break;
            }
            default:bug(${a.call_msg[0]},ty.debug());
        }
        if(layout.fn_can_unwind(tcx,@fn_def_id,abi)){
${notes(12,"let","lint_root")}            let lint_root=body.source_scopes.at(terminator.source_info.scope)
                .local_data.as_ref().unwrap_crate_local().lint_root;
            let span=terminator.source_info.span;
            let @foreign=@fn_def_id!==None;
            tcx.emit_node_span_lint(
                @FFI_UNWIND_CALLS,
                lint_root,
                span,
                diagnostics.@FfiUnwindCall({span,@foreign}),
            );
            @tainted=true;
        }
    }
    return @tainted;
}

function required_panic_strategy(tcx:TyCtxt,_:LocalCrate):Option<PanicStrategy>{
    let @local_strategy=tcx.sess.panic_strategy().tag;
    if(tcx.is_panic_runtime(LOCAL_CRATE)){
        return Some(@local_strategy);
    }
    switch(@local_strategy){
        case PanicStrategy.Abort:case PanicStrategy.ImmediateAbort:return Some(@local_strategy);
    }
    for(let def_id of tcx.hir_body_owners()){
        if(tcx.has_ffi_unwind_calls(def_id)){
${notes(12,"return","Some","(","PanicStrategy")}            return Some(PanicStrategy.Unwind);
        }
    }
${notes(4,"None")}    return None;
}

export function @provide(providers:Providers){
    Object.assign(providers,{has_ffi_unwind_calls,required_panic_strategy});
}
${notes(0)}`;
}
