import {read} from "./choice-head";
import type {Row} from "./item-syntax";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {visitorSource} from "./visitor-source";
import {need} from "./traversal-model";
import {returnEdgeInputs} from "./return-edge-inputs";

// A first mutable scan queues spans and drops return edges. The later lint
// search consults fresh predecessors only after all mutations have run.
function parse(row:Row){
  const a=read(row,`
pub(super) struct @LintAndRemoveUninhabited;
impl<'@life> crate::MirPass<'@life> for @LintAndRemoveUninhabited {
    #[tracing::instrument(level = "debug", skip_all)]
    fn run_pass(&self, tcx: TyCtxt<'@life>, body: &mut Body<'@life>) {
        let @def_id = body.source.def_id().expect_local();
        tracing::debug!(?@def_id);
        let @parent_module = tcx.parent_module_from_def_id(@def_id);
        let @typing_env = body.typing_env(tcx);
        let @return_ty_is_inhabited = matches!(tcx.def_kind(@def_id), DefKind::Fn | DefKind::AssocFn)
            && body.local_decls[RETURN_PLACE].ty.is_inhabited_from(tcx, @parent_module, @typing_env);
        let mut @lints = vec![];
        for @bbdata in body.basic_blocks.as_mut() {
            let @term = &mut @bbdata.terminator;
            let TerminatorKind::Call { ref mut target, destination, .. } = @term.kind else {
                continue;
            };
            let Some(@target_bb) = *target else { continue };
            let ty = destination.ty(&body.local_decls, tcx).ty;
            let @ty_is_inhabited = ty.is_inhabited_from(tcx, @parent_module, @typing_env);
            if !@ty_is_inhabited {
                if !ty.is_never() && @return_ty_is_inhabited {
                    @lints.push((@target_bb, ty, @term.source_info.span));
                }
                *target = None;
            }
        }
        for (@target_bb, @orig_ty, @orig_span) in @lints {
            if @orig_span.in_external_macro(tcx.sess.source_map()) {
                continue;
            }
            let Some((@target_loc, descr)) = @find_unreachable_code_from(@target_bb, body) else {
                continue;
            };
            let @lint_root = body.source_scopes[@target_loc.scope]
                .local_data
                .as_ref()
                .unwrap_crate_local()
                .lint_root;
            tcx.emit_node_span_lint(
                @UNREACHABLE_CODE,
                @lint_root,
                @target_loc.span,
                @UnreachableDueToUninhabited {
                    expr: @target_loc.span,
                    orig: @orig_span,
                    descr,
                    ty: @orig_ty,
                },
            );
        }
    }
    fn policy(&self, _ctx: &crate::PassCtx<'_>) -> PassPolicy {
        PassPolicy::Required
    }
}
#[tracing::instrument(level = "debug", skip(body), ret)]
fn @find_unreachable_code_from<'@life>(
    @bb: BasicBlock,
    body: &Body<'@life>,
) -> Option<(SourceInfo, &'static str)> {
    let @bbdata = &body.basic_blocks[@bb];
    for @stmt in &@bbdata.statements {
        match &@stmt.kind {
            StatementKind::Assign((_, Rvalue::Use(Operand::Constant(const_), _)))
                if const_.ty().is_unit() =>
            {
                continue;
            }
            StatementKind::Assign((place, _)) if place.as_local() == Some(RETURN_PLACE) => {
                continue;
            }
            StatementKind::StorageLive(_)
            | StatementKind::StorageDead(_)
            | StatementKind::BackwardIncompatibleDropHint { .. } => {
                continue;
            }
            StatementKind::FakeRead(..) => return Some((@stmt.source_info, "definition")),
            _ => return Some((@stmt.source_info, "expression")),
        }
    }
    let @term = &@bbdata.terminator;
    match @term.kind {
        TerminatorKind::Goto { target, .. } | TerminatorKind::Drop { target, .. } => {
            if &body.basic_blocks.predecessors()[target][..] == &[@bb] {
                @find_unreachable_code_from(target, body)
            } else {
                None
            }
        }
        TerminatorKind::Return => None,
        _ => Some((@term.source_info, "expression")),
    }
}
`);
  const seen=new Set("self tcx body _ctx kind found target destination ty place rvalue descr preds debug StatementKind TerminatorKind PassPolicy".split(" "));
  for(const [key,[name]] of Object.entries(a)){
    need(typeName(name)===name,"escaped edge binding");
    if(key==="life")continue;
    need(!seen.has(name),"overlapping edge name "+name);
    seen.add(name);
  }
  return {a};
}
export function pruneReturnEdges(tokens:Row,get:()=>RecordIndex){
  if(!["is_inhabited_from","emit_node_span_lint","MirPass","predecessors","RETURN_PLACE"].every(t=>tokens.includes(t)))return;
  const {a,d,emit,notes}=visitorSource(tokens,parse);
  const api=returnEdgeInputs(get(),d,a.UNREACHABLE_CODE[0],a.UnreachableDueToUninhabited[0],a.def_id[0]);
  return notes(0,"use")+emit`import {DefKind,@UNREACHABLE_CODE,BasicBlock,SourceInfo,Body,RETURN_PLACE,StatementKind,TerminatorKind,TyCtxt,@UnreachableDueToUninhabited,debug} from "${api}";
import * as crate from ".";
import {PassPolicy} from ".";
${notes(0,"pub","(","super")}export class @LintAndRemoveUninhabited<@life> extends crate.MirPass<@life,Body<@life>> {
    readonly type_name="@LintAndRemoveUninhabited";
    run_pass(tcx:TyCtxt<@life>,body:Body<@life>){
        let @def_id=body.source.def_id().expect_local();
        debug("?@def_id")?.(@def_id);
        let @parent_module=tcx.parent_module_from_def_id(@def_id);
        let @typing_env=body.typing_env(tcx);
${notes(8,"let","return_ty_is_inhabited")}        let kind=tcx.def_kind(@def_id).tag;
        let @return_ty_is_inhabited=(kind===DefKind.Fn||kind===DefKind.AssocFn)
            &&body.local_decls[RETURN_PLACE].ty.is_inhabited_from(tcx,@parent_module,@typing_env);
        let @lints=[];
        for(let @bbdata of body.basic_blocks.as_mut()){
            let @term=@bbdata.terminator;
            if(@term.kind.tag!==TerminatorKind.Call)continue;
            let {target,destination}=@term.kind;
            let @target_bb=target;
            if(@target_bb===null)continue;
            let ty=destination.ty(body.local_decls,tcx).ty;
            let @ty_is_inhabited=ty.is_inhabited_from(tcx,@parent_module,@typing_env);
            if(!@ty_is_inhabited){
${notes(16,"if","!","ty",".","is_never")}                if(!ty.is_never()&&@return_ty_is_inhabited){
                    @lints.push({@target_bb,ty,span:@term.source_info.span});
                }
${notes(16,"*","target","=")}                @term.kind.target=null;
            }
        }
        for(let {@target_bb,ty:@orig_ty,span:@orig_span} of @lints){
            if(@orig_span.in_external_macro(tcx.sess.source_map()))continue;
            let found=@find_unreachable_code_from(@target_bb,body);
            if(!found)continue;
            let [@target_loc,descr]=found;
            let @lint_root=body.source_scopes.at(@target_loc.scope).local_data.as_ref().unwrap_crate_local().lint_root;
            tcx.emit_node_span_lint(
                @UNREACHABLE_CODE,@lint_root,@target_loc.span,
                new @UnreachableDueToUninhabited({expr:@target_loc.span,orig:@orig_span,descr,ty:@orig_ty}),
            );
        }
    }
    policy(_ctx:crate.PassCtx<unknown>):PassPolicy{
${notes(8,"PassPolicy","::","Required")}        return PassPolicy.Required;
    }
}
${notes(0,"fn","find_unreachable_code_from")}function @find_unreachable_code_from<@life>(@bb:BasicBlock,body:Body<@life>):[SourceInfo,string]|null{
    let @bbdata=body.basic_blocks.at(@bb);
    for(let @stmt of @bbdata.statements){
        let kind=@stmt.kind;
        if(kind.kind===StatementKind.Assign){
            let {lhs:place,rvalue}=kind.Assign;
${notes(12,"StatementKind","::","Assign")}            if(rvalue.kind==="Use"&&rvalue.Use[0].tag==="Constant"&&rvalue.Use[0].payload.ty().is_unit())continue;
${notes(12,"StatementKind","::","Assign")}            if(place.as_local()===RETURN_PLACE)continue;
        }
        switch(kind.kind){
            case StatementKind.StorageLive:
            case StatementKind.StorageDead:
            case StatementKind.BackwardIncompatibleDropHint:continue;
            case StatementKind.FakeRead:return [@stmt.source_info,"definition"];
            default:return [@stmt.source_info,"expression"];
        }
    }
    let @term=@bbdata.terminator;
    switch(@term.kind.tag){
${notes(8,"TerminatorKind","::","Goto")}        case TerminatorKind.Goto:case TerminatorKind.Drop:{
            let {target}=@term.kind;
            let preds=body.basic_blocks.predecessors().at(target);
            if(preds.length===1&&preds[0]===@bb)return @find_unreachable_code_from(target,body);
            return null;
        }
        case TerminatorKind.Return:return null;
        default:return [@term.source_info,"expression"];
    }
}
`+notes(0);
}
