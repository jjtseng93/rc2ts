import {typeName} from "./record-fields";
import {read} from "./choice-head";
import type {Row} from "./item-syntax";
import type {RecordIndex} from "./record-index";
import {visitorSource} from "./visitor-source";
import {need} from "./traversal-model";
import {unwindInputs} from "./unwind-inputs";

function parse(row:Row){
  const a=read(row,`
#[derive(PartialEq)]
pub(super) struct @pass;
impl<'tcx> crate::MirPass<'tcx> for @pass {
    fn run_pass(&self, tcx: TyCtxt<'tcx>, body: &mut Body<'tcx>) {
        let def_id = body.source.def_id();
        let kind = tcx.def_kind(def_id);
        if !kind.is_fn_like() {
            return;
        }
        let @supports = !(tcx.sess.target.is_like_wasm
            && tcx.sess.panic_strategy() == PanicStrategy::Abort
            && !tcx.asm_target_features(def_id).contains(&sym::@feature));
        let @body_ty = tcx.type_of(def_id).skip_binder();
        let @body_abi = match @body_ty.kind() {
            ty::FnDef(..) => @body_ty.fn_sig_abi(tcx),
            ty::Closure(..) => ExternAbi::RustCall,
            ty::CoroutineClosure(..) => ExternAbi::RustCall,
            ty::Coroutine(..) => ExternAbi::Rust,
            ty::Error(_) => return,
            _ => span_bug!(body.span, @@message0, @body_ty),
        };
        let @body_can_unwind = @layout::@can(tcx, Some(def_id), @body_abi);
        for @block in body.basic_blocks.as_mut() {
            let terminator = &mut @block.terminator;
            let span = terminator.source_info.span;
            if let TerminatorKind::UnwindResume = &terminator.kind {
                if !@supports {
                    terminator.kind = TerminatorKind::Unreachable;
                } else if !@body_can_unwind {
                    terminator.kind = TerminatorKind::UnwindTerminate(UnwindTerminateReason::Abi);
                }
            }
            if @block.is_cleanup {
                continue;
            }
            let @call_can_unwind = match &terminator.kind {
                TerminatorKind::Call { func, .. } => {
                    let ty = func.ty(&body.local_decls, tcx);
                    let abi = ty.fn_sig_abi(tcx);
                    let @fn_def_id = match ty.kind() {
                        ty::FnPtr(..) => None,
                        ty::FnDef(def_id, _) => Some(def_id),
                        _ => span_bug!(span, @@message1, ty),
                    };
                    @layout::@can(tcx, @fn_def_id, abi)
                }
                TerminatorKind::Drop { .. } => {
                    tcx.sess.opts.unstable_opts.panic_in_drop == PanicStrategy::Unwind
                        && @layout::@can(tcx, None, ExternAbi::Rust)
                }
                TerminatorKind::Assert { .. } | TerminatorKind::FalseUnwind { .. } => {
                    @layout::@can(tcx, None, ExternAbi::Rust)
                }
                TerminatorKind::InlineAsm { options, .. } => {
                    options.contains(InlineAsmOptions::MAY_UNWIND)
                }
                _ if terminator.unwind().is_some() => {
                    span_bug!(span, @@message2, terminator)
                }
                _ => continue,
            };
            if !@call_can_unwind || !@supports {
                let @cleanup = @block.terminator.unwind_mut().unwrap();
                *@cleanup = UnwindAction::Unreachable;
            } else if !@body_can_unwind
                && matches!(terminator.unwind(), Some(UnwindAction::Continue))
            {
                let @cleanup = @block.terminator.unwind_mut().unwrap();
                *@cleanup = UnwindAction::Terminate(UnwindTerminateReason::Abi);
            }
        }
        super::simplify::@remove(body);
    }
    fn policy(&self, _ctx: &crate::PassCtx<'_>) -> PassPolicy {
        PassPolicy::Required
    }
}
`);
  for(const m of [a.message0,a.message1,a.message2])
    need(/^"[^"\\{}]*\{:\?\}[^"\\{}]*"$/.test(m[0]),"span diagnostic");
  need(a.can[0]==="fn_can_unwind"&&a.layout[0]==="layout"&&a.feature[0]==="exception_handling","unwind guards");
  const reserved=new Set("ty tcx body terminator func layout crate options target kind def_id span abi Some None simplify PassPolicy ExternAbi InlineAsmOptions TyCtxt PanicStrategy TerminatorKind UnwindAction".split(" "));
  for(const key of ["pass","block","body_ty","body_abi","body_can_unwind","call_can_unwind","fn_def_id","supports","cleanup"]){
    const id=typeName(a[key][0]);
    need(!reserved.has(id),"shadowed unwind binding "+id);
    reserved.add(id);
  }
  return {a};
}

export function unwindPass(tokens:Row,get:()=>RecordIndex){
  if(!["target","fn_can_unwind","UnwindResume","panic_in_drop","InlineAsmOptions"].every(x=>tokens.includes(x)))return;
  const {a,d,notes,emit}=visitorSource(tokens,parse);
  const api=unwindInputs(get(),tokens,d,a.remove[0]);
  return notes(0,"use")+emit`import {ExternAbi,InlineAsmOptions,Body,TyCtxt,ty,@layout,span_bug,sym,PanicStrategy,TerminatorKind,UnwindTerminateReason,UnwindAction,Some,None,simplify} from "${api}";
import * as crate from ".";
import {PassPolicy} from ".";

${notes(0,"struct")}export class @pass<tcx> extends crate.MirPass<tcx,Body<tcx>>{
    readonly type_name="@pass";
    run_pass(tcx:TyCtxt<tcx>,body:Body<tcx>){
        let def_id=body.source.def_id();
        let kind=tcx.def_kind(def_id);
${notes(8,"if","!","kind")}        if(!kind.is_fn_like()){
            return;
        }
${notes(8,"let","supports")}        let @supports=!(tcx.sess.target.is_like_wasm
            && tcx.sess.panic_strategy().tag===PanicStrategy.Abort
            && !tcx.asm_target_features(def_id).contains(sym.@feature));

${notes(8,"let","body_ty")}        let @body_ty=tcx.type_of(def_id).skip_binder();
        let @body_abi;
        switch(@body_ty.kind().tag){
            case ty.FnDef:@body_abi=@body_ty.fn_sig_abi(tcx);break;
            case ty.Closure:@body_abi=ExternAbi.RustCall;break;
            case ty.CoroutineClosure:@body_abi=ExternAbi.RustCall;break;
            case ty.Coroutine:@body_abi=ExternAbi.Rust;break;
            case ty.Error:return;
            default:span_bug(body.span,${a.message0[0]},@body_ty.debug());
        }
        let @body_can_unwind=@layout.@can(tcx,Some(def_id),@body_abi);
${notes(8,"for","block")}        for(let @block of body.basic_blocks.as_mut()){
            let terminator=@block.terminator;
            let span=terminator.source_info.span;
${notes(12,"if","let","TerminatorKind")}            if(terminator.kind.tag===TerminatorKind.UnwindResume){
                if(!@supports){
                    terminator.kind={tag:TerminatorKind.Unreachable};
                }else if(!@body_can_unwind){
                    terminator.kind={tag:TerminatorKind.UnwindTerminate,data:UnwindTerminateReason.Abi};
                }
            }
            if(@block.is_cleanup){
                continue;
            }
            let @call_can_unwind;
            switch(terminator.kind.tag){
                case TerminatorKind.Call:{
                    let {func}=terminator.kind;
                    let ty=func.ty(body.local_decls,tcx);
                    let abi=ty.fn_sig_abi(tcx);
                    let @fn_def_id;
                    let kind=ty.kind();
                    switch(kind.tag){
                        case "FnPtr":@fn_def_id=None;break;
                        case "FnDef":@fn_def_id=Some(kind.def_id);break;
                        default:span_bug(span,${a.message1[0]},ty.debug());
                    }
                    @call_can_unwind=@layout.@can(tcx,@fn_def_id,abi);
                    break;
                }
                case TerminatorKind.Drop:{
                    @call_can_unwind=tcx.sess.opts.unstable_opts.panic_in_drop.tag===PanicStrategy.Unwind
                        && @layout.@can(tcx,None,ExternAbi.Rust);
                    break;
                }
                case TerminatorKind.Assert:case TerminatorKind.FalseUnwind:{
                    @call_can_unwind=@layout.@can(tcx,None,ExternAbi.Rust);
                    break;
                }
                case TerminatorKind.InlineAsm:{
                    let {options}=terminator.kind;
                    @call_can_unwind=options.contains(InlineAsmOptions.MAY_UNWIND);
                    break;
                }
                default:
                    if(terminator.unwind().is_some())span_bug(span,${a.message2[0]},terminator.debug());
                    continue;
            }
            if(!@call_can_unwind||!@supports){
${notes(16,"let","cleanup")}                let @cleanup=@block.terminator.unwind_mut().unwrap();
                @cleanup.value=UnwindAction.Unreachable;
            }else if(!@body_can_unwind&&terminator.unwind().value?.tag===UnwindAction.Continue){
${notes(16,"let","cleanup")}                let @cleanup=@block.terminator.unwind_mut().unwrap();
                @cleanup.value=UnwindAction.Terminate(UnwindTerminateReason.Abi);
            }
        }
${notes(8,"super","::","simplify")}        simplify.@remove(body);
    }
${notes(4,"fn","policy")}    policy(_ctx:crate.PassCtx<unknown>):PassPolicy{
${notes(8,"PassPolicy","::","Required")}        return PassPolicy.Required
    }
}
${notes(0)}`;
}
