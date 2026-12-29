import {read} from "./choice-head";
import type {Row} from "./item-syntax";
import type {RecordIndex} from "./record-index";
import {visitorSource} from "./visitor-source";
import {padInputs} from "./pad-inputs";

export function landingPads(tokens:Row,get:()=>RecordIndex){
  if(!["MirPatch","resume_block","instantiate_mir_and_normalize_erasing_regions","postorder"].every(t=>tokens.includes(t)))return;
  const {d,notes,emit}=visitorSource(tokens,row=>({a:read(row,`
pub(super) struct @RemoveNoopLandingPads;
impl<'tcx> crate::MirPass<'tcx> for @RemoveNoopLandingPads {
    fn policy(&self, ctx: &crate::PassCtx<'_>) -> PassPolicy {
        PassPolicy::optional(ctx.panic_strategy().unwinds())
    }
    #[instrument(level = "debug", skip(self, tcx, @body))]
    fn run_pass(&self, tcx: TyCtxt<'tcx>, @body: &mut Body<'tcx>) {
        let def_id = @body.source.def_id();
        debug!(?def_id);
        let @has_resume = @body
            .basic_blocks
            .iter_enumerated()
            .any(|(_bb, block)| matches!(block.terminator.kind, TerminatorKind::UnwindResume));
        if !@has_resume {
            debug!("no resume block in MIR");
            return;
        }
        let @nop_landing_pads = @find_noop_landing_pads(tcx, @body, None);
        if @nop_landing_pads.is_empty() {
            debug!("no nop landing pads in MIR");
            return;
        }
        let resume_block = {
            let mut @patch = MirPatch::new(@body);
            let resume_block = @patch.resume_block();
            @patch.apply(@body);
            resume_block
        };
        debug!(?resume_block);
        let basic_blocks = @body.basic_blocks.as_mut();
        for (bb, @bbdata) in basic_blocks.iter_enumerated_mut() {
            debug!("processing {:?}", bb);
            if let Some(@unwind) = @bbdata.terminator.unwind_mut()
                && let UnwindAction::Cleanup(unwind_bb) = *@unwind
                && @nop_landing_pads.contains(unwind_bb)
            {
                debug!("    removing noop landing pad");
                *@unwind = UnwindAction::Continue;
            }
            @bbdata.terminator.successors_mut(|target| {
                if *target != resume_block && @nop_landing_pads.contains(*target) {
                    debug!("    folding noop jump to {:?} to resume block", target);
                    *target = resume_block;
                }
            });
        }
    }
}
impl @RemoveNoopLandingPads {
    fn @is_nop_landing_pad<'tcx>(
        &self,
        tcx: TyCtxt<'tcx>,
        @bbdata: &BasicBlockData<'tcx>,
        @body: &Body<'tcx>,
        @nop_landing_pads: &DenseBitSet<BasicBlock>,
        @extra: Option<(Instance<'tcx>, ty::TypingEnv<'tcx>)>,
    ) -> bool {
        for @stmt in &@bbdata.statements {
            match &@stmt.kind {
                StatementKind::FakeRead(..)
                | StatementKind::StorageLive(_)
                | StatementKind::StorageDead(_)
                | StatementKind::StorageAlloc(_)
                | StatementKind::PlaceMention(..)
                | StatementKind::AscribeUserType(..)
                | StatementKind::Coverage(..)
                | StatementKind::ConstEvalCounter
                | StatementKind::BackwardIncompatibleDropHint { .. }
                | StatementKind::Nop => {
                }
                StatementKind::Assign((place, Rvalue::Use(..) | Rvalue::Discriminant(_))) => {
                    if place.as_local().is_some() {
                    } else {
                        return false;
                    }
                }
                StatementKind::Assign { .. }
                | StatementKind::SetDiscriminant { .. }
                | StatementKind::Intrinsic(..) => {
                    return false;
                }
            }
        }
        let terminator = &@bbdata.terminator;
        match terminator.kind {
            TerminatorKind::Goto { .. }
            | TerminatorKind::UnwindResume
            | TerminatorKind::SwitchInt { .. }
            | TerminatorKind::FalseEdge { .. }
            | TerminatorKind::FalseUnwind { .. } => {
                terminator.successors().all(|succ| @nop_landing_pads.contains(succ))
            }
            TerminatorKind::Drop { place, .. } => {
                if let Some((@instance, @typing_env)) = @extra {
                    let ty = place.ty(@body, tcx).ty;
                    debug!("monomorphize: instance={instance:?}");
                    let ty = @instance.instantiate_mir_and_normalize_erasing_regions(
                        tcx,
                        @typing_env,
                        ty::EarlyBinder::bind(tcx, ty),
                    );
                    let @drop_fn = Instance::resolve_drop_glue(tcx, ty);
                    if let ty::InstanceKind::Shim(ty::ShimKind::DropGlue(_, None)) = @drop_fn.def {
                        return terminator.successors().all(|succ| @nop_landing_pads.contains(succ));
                    }
                }
                false
            }
            TerminatorKind::CoroutineDrop
            | TerminatorKind::Yield { .. }
            | TerminatorKind::Return
            | TerminatorKind::UnwindTerminate(_)
            | TerminatorKind::Unreachable
            | TerminatorKind::Call { .. }
            | TerminatorKind::TailCall { .. }
            | TerminatorKind::Assert { .. }
            | TerminatorKind::InlineAsm { .. } => false,
        }
    }
}
pub(crate) fn @find_noop_landing_pads_for_instance<'tcx>(
    tcx: TyCtxt<'tcx>,
    @body: &Body<'tcx>,
    @instance: Instance<'tcx>,
    @typing_env: ty::TypingEnv<'tcx>,
) -> DenseBitSet<BasicBlock> {
    @find_noop_landing_pads(tcx, @body, Some((@instance, @typing_env)))
}
fn @find_noop_landing_pads<'tcx>(
    tcx: TyCtxt<'tcx>,
    @body: &Body<'tcx>,
    @extra: Option<(Instance<'tcx>, ty::TypingEnv<'tcx>)>,
) -> DenseBitSet<BasicBlock> {
    let mut @nop_landing_pads = DenseBitSet::new_empty(@body.basic_blocks.len());
    for (bb, @bb_data) in traversal::postorder(@body) {
        let @is_nop_landing_pad =
            @RemoveNoopLandingPads.@is_nop_landing_pad(tcx, @bb_data, @body, &@nop_landing_pads, @extra);
        if @is_nop_landing_pad {
            @nop_landing_pads.insert(bb);
        }
        debug!("    is_nop_landing_pad({:?}) = {}", bb, @is_nop_landing_pad);
    }
    @nop_landing_pads
}
`)}));
  const api=padInputs(get(),d);
  return emit`import {DenseBitSet,BasicBlock,BasicBlockData,Body,TerminatorKind,StatementKind,Rvalue,UnwindAction,traversal,ty,Instance,TyCtxt,Session,checkDef,debug,MirPatch,Option,Some,None,bool} from "${api}";
import * as crate from ".";
import {PassPolicy} from ".";
${notes(0,"pub","(","super")}export class @RemoveNoopLandingPads<tcx> extends crate.MirPass<tcx,Body<tcx>>{
    readonly type_name="RemoveNoopLandingPads";
    policy(ctx:Session<tcx>):PassPolicy{
${notes(8,"PassPolicy","::","optional")}        return PassPolicy.optional(ctx.deref().panic_strategy().unwinds());
    }
    run_pass(tcx:TyCtxt<tcx>,@body:Body<tcx>){
        let def_id=@body.source.def_id();
        debug("def_id",{def_id});
${notes(8,"let","has_resume")}        let @has_resume=@body.basic_blocks.iter_enumerated().some(({block})=>block.terminator.kind.tag===TerminatorKind.UnwindResume);
        if(!@has_resume){
            debug("no resume block in MIR");
            return;
        }
        let @nop_landing_pads=@find_noop_landing_pads(tcx,@body,None);
        if(@nop_landing_pads.is_empty()){
            debug("no nop landing pads in MIR");
            return;
        }
${notes(8,"let","resume_block")}        let resume_block;
        {
            let @patch=MirPatch.new(@body);
            resume_block=@patch.resume_block();
            @patch.apply(@body);
        }
        debug("resume_block",{resume_block});
        let basic_blocks=@body.basic_blocks.as_mut();
        for(let index=0;index<basic_blocks.length;index++){
            let bb=BasicBlock.new(index);
            let @bbdata=@body.basic_blocks.at(bb);
            debug("processing {:?}",{bb});
            let @unwind=@bbdata.terminator.unwind_mut();
            if(@unwind&&@unwind.value.tag===UnwindAction.Cleanup&&@nop_landing_pads.contains(@unwind.value.data)){
                debug("    removing noop landing pad");
                @unwind.value=UnwindAction.Continue;
            }
            @bbdata.terminator.successors_mut(target=>{
                if(target!==resume_block&&@nop_landing_pads.contains(target)){
                    debug("    folding noop jump to {:?} to resume block",{target});
                    return resume_block;
                }
                return target;
            });
        }
    }
    static @is_nop_landing_pad<tcx>(tcx:TyCtxt<tcx>,@bbdata:BasicBlockData<tcx>,@body:Body<tcx>,
${notes(8,"extra",":","Option")}        @nop_landing_pads:DenseBitSet<BasicBlock>,@extra:Option<{@instance:Instance<tcx>,@typing_env:ty.TypingEnv<tcx>}>):bool{
        for(let @stmt of @bbdata.statements){
            switch(@stmt.kind.kind){
                case StatementKind.FakeRead:
                case StatementKind.StorageLive:
                case StatementKind.StorageDead:
                case StatementKind.StorageAlloc:
                case StatementKind.PlaceMention:
                case StatementKind.AscribeUserType:
                case StatementKind.Coverage:
                case StatementKind.ConstEvalCounter:
                case StatementKind.BackwardIncompatibleDropHint:
${notes(16,"}","StatementKind","::","Assign")}                case StatementKind.Nop:break;
                case StatementKind.Assign:{
                    let {lhs:place,rvalue}=@stmt.kind.Assign;
${notes(20,"}","else","{","return","false")}                    if((rvalue.kind===Rvalue.Use||rvalue.kind===Rvalue.Discriminant)&&place.as_local()!==None)break;
                    return false;
                }
                case StatementKind.SetDiscriminant:
                case StatementKind.Intrinsic:return false;
            }
        }
        let terminator=@bbdata.terminator;
        switch(terminator.kind.tag){
            case TerminatorKind.Goto:
            case TerminatorKind.UnwindResume:
            case TerminatorKind.SwitchInt:
            case TerminatorKind.FalseEdge:
            case TerminatorKind.FalseUnwind:
                return terminator.successors().all(succ=>@nop_landing_pads.contains(succ));
            case TerminatorKind.Drop:{
                if(@extra!==None){
                    let {@instance,@typing_env}=@extra;
                    let value=terminator.kind.place.ty(@body,tcx).ty;
                    debug("monomorphize: instance={instance:?}",@instance);
                    let t=@instance.instantiate_mir_and_normalize_erasing_regions(tcx,@typing_env,ty.EarlyBinder.bind(tcx,value));
                    let @drop_fn=Instance.resolve_drop_glue(tcx,t);
                    checkDef(@drop_fn);
                    let def=@drop_fn.def;
                    let shim=def.tag===ty.InstanceKind.Shim?def.shim:null;
                    if(shim&&shim.tag===ty.ShimKind.DropGlue&&shim.ty===None){
${notes(24,"return","terminator",".","successors")}                        return terminator.successors().all(succ=>@nop_landing_pads.contains(succ));
                    }
                }
                return false;
            }
            case TerminatorKind.CoroutineDrop:
            case TerminatorKind.Yield:
            case TerminatorKind.Return:
            case TerminatorKind.UnwindTerminate:
            case TerminatorKind.Unreachable:
            case TerminatorKind.Call:
            case TerminatorKind.TailCall:
            case TerminatorKind.Assert:
            case TerminatorKind.InlineAsm:return false;
        }
    }
}
${notes(0,"pub","(","crate",")","fn","find_noop_landing_pads_for_instance")}export function @find_noop_landing_pads_for_instance<tcx>(
    tcx:TyCtxt<tcx>,@body:Body<tcx>,@instance:Instance<tcx>,@typing_env:ty.TypingEnv<tcx>
):DenseBitSet<BasicBlock>{
    return @find_noop_landing_pads(tcx,@body,Some({@instance,@typing_env}))
}
function @find_noop_landing_pads<tcx>(
    tcx:TyCtxt<tcx>,@body:Body<tcx>,@extra:Option<{@instance:Instance<tcx>,@typing_env:ty.TypingEnv<tcx>}>
):DenseBitSet<BasicBlock>{
    let @nop_landing_pads=DenseBitSet.new_empty<BasicBlock>(@body.basic_blocks.len());
${notes(4,"for","(","bb",",","bb_data")}    for(let [bb,@bb_data] of traversal.postorder<tcx,BasicBlockData<tcx>,BasicBlock>(@body)){
        let @is_nop_landing_pad=@RemoveNoopLandingPads.@is_nop_landing_pad(tcx,@bb_data,@body,@nop_landing_pads,@extra);
        if(@is_nop_landing_pad)@nop_landing_pads.insert(bb);
        debug("    is_nop_landing_pad({:?}) = {}",{bb,@is_nop_landing_pad});
    }
    return @nop_landing_pads;
}
`+notes(0);
}
