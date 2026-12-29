import {read} from "./choice-head";
import type {Row} from "./item-syntax";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {visitorSource} from "./visitor-source";
import {need} from "./traversal-model";
import {tailInputs} from "./tail-inputs";

// Reverse tail scans mutate Copy in place. The enum's payload is a Place
// for both Copy and Move. Update only the tag after checking all uses.
function parse(row:Row){
  const a=read(row,`
pub(super) struct @TailCopyToMove;
impl<'tcx> crate::MirPass<'tcx> for @TailCopyToMove {
    fn policy(&self, ctx: &crate::PassCtx<'_>) -> PassPolicy {
        PassPolicy::optional(
            ctx.mir_opt_level() >= 2 && ctx.opts.unstable_opts.mir_move_elimination,
        )
    }
    #[tracing::instrument(level = "trace", skip(self, _tcx, body))]
    fn run_pass(&self, _tcx: TyCtxt<'tcx>, body: &mut Body<'tcx>) {
        let @borrowed = borrowed_locals(body);
        let @predecessors = body.basic_blocks.predecessors().clone();
        let mut @stack = Vec::new();
        for (@bb, @data) in body.basic_blocks.iter_enumerated() {
            if matches!(@data.terminator.kind, TerminatorKind::Return) {
                let mut @used_after = DenseBitSet::new_empty(body.local_decls.len());
                @used_after.insert(RETURN_PLACE);
                @stack.push(@TailState { block: @bb, @used_after });
            }
        }
        while let Some(mut @state) = @stack.pop() {
            if @scan_block(body, @state.block, &mut @state.@used_after, &@borrowed).is_break() {
                continue;
            }
            let mut @first = None;
            for @pred in @predecessors[@state.block].iter().copied() {
                let @terminator = &body.basic_blocks[@pred].terminator;
                if let TerminatorKind::Goto { @target, .. } = @terminator.kind {
                    debug_assert_eq!(@target, @state.block);
                    if @first.is_none() {
                        @first = Some(@pred);
                    } else {
                        @stack.push(@TailState { block: @pred, @used_after: @state.@used_after.clone() });
                    }
                }
            }
            if let Some(@pred) = @first {
                @stack.push(@TailState { block: @pred, @used_after: @state.@used_after });
            }
        }
    }
}
struct @TailState {
    block: BasicBlock,
    @used_after: DenseBitSet<Local>,
}
fn @scan_block<'tcx>(
    body: &mut Body<'tcx>,
    @block: BasicBlock,
    @used_after: &mut DenseBitSet<Local>,
    @borrowed: &DenseBitSet<Local>,
) -> ControlFlow<()> {
    for @statement in body.basic_blocks.as_mut_preserves_cfg()[@block].statements.iter_mut().rev() {
        match &mut @statement.kind {
            StatementKind::StorageLive(_) | StatementKind::StorageDead(_) | StatementKind::Nop => {}
            StatementKind::Assign((@place, @rhs)) => {
                if @place.is_indirect_first_projection() {
                    return ControlFlow::Break(());
                }
                if @borrowed.contains(@place.local) {
                    return ControlFlow::Break(());
                }
                @record_place_locals(*@place, @used_after);
                @process_rvalue(@rhs, @used_after)?;
            }
            StatementKind::SetDiscriminant { @place, .. } => {
                if @place.is_indirect_first_projection() {
                    return ControlFlow::Break(());
                }
                if @borrowed.contains(@place.local) {
                    return ControlFlow::Break(());
                }
                @record_place_locals(**@place, @used_after);
            }
            _ => {
                return ControlFlow::Break(());
            }
        }
    }
    ControlFlow::Continue(())
}
fn @record_place_locals<'tcx>(@place: Place<'tcx>, @used_after: &mut DenseBitSet<Local>) {
    for @local in @place.as_ref().accessed_locals() {
        @used_after.insert(@local);
    }
}
fn @process_rvalue<'tcx>(
    @rvalue: &mut Rvalue<'tcx>,
    @used_after: &mut DenseBitSet<Local>,
) -> ControlFlow<()> {
    match @rvalue {
        Rvalue::Use(@operand, _) => @process_operand(@operand, @used_after),
        Rvalue::Aggregate(_, @operands) => {
            for @operand in @operands.iter_mut().rev() {
                @process_operand(@operand, @used_after)?;
            }
            ControlFlow::Continue(())
        }
        _ => {
            ControlFlow::Break(())
        }
    }
}
fn @process_operand<'tcx>(
    @operand: &mut Operand<'tcx>,
    @used_after: &mut DenseBitSet<Local>,
) -> ControlFlow<()> {
    let @place = match @operand {
        Operand::Copy(@place) | Operand::Move(@place) if @place.is_indirect_first_projection() => {
            return ControlFlow::Break(());
        }
        Operand::Copy(@place) => {
            let @place = *@place;
            if !@used_after.contains(@place.local) {
                *@operand = Operand::Move(@place);
            }
            Some(@place)
        }
        Operand::Move(@place) => Some(*@place),
        Operand::Constant(_) | Operand::RuntimeChecks(_) => None,
    };
    if let Some(@place) = @place {
        @record_place_locals(@place, @used_after);
    }
    ControlFlow::Continue(())
}
`);
  need(a.target[0]==="target"&&a.place[0]==="place","unexpected shorthand field");
  const seen=new Set("self ctx _tcx body i statements tcx kind option".split(" "));
  for(const [name] of Object.values(a)){
    need(typeName(name)===name&&!seen.has(name),"invalid local or capture "+name);
    seen.add(name);
  }
  return {a};
}

export function tailCopies(tokens:Row,get:()=>RecordIndex){
  if(!["DenseBitSet","ControlFlow","predecessors","is_indirect_first_projection","accessed_locals"].every(t=>tokens.includes(t)))return;
  const {d,emit,notes}=visitorSource(tokens,parse);
  const {api,base,provider}=tailInputs(get(),d);
  return notes(0,"use")+emit`import {ControlFlow,DenseBitSet,Local,Body,TyCtxt,TerminatorKind,StatementKind,Rvalue,Operand,Place,BasicBlock,RETURN_PLACE,debug_assert_eq,option} from "${api}";
import {borrowed_locals} from "${provider}";
import * as crate from "${base}";
import {PassPolicy} from "${base}";

export class @TailCopyToMove<tcx> extends crate.MirPass<tcx,Body<tcx>>{
    readonly type_name="@TailCopyToMove";
    policy(ctx:crate.PassCtx<unknown>):PassPolicy{
        return PassPolicy.optional(ctx.mir_opt_level()>=2&&option(ctx.deref().opts.unstable_opts,"mir_move_elimination"));
    }
    run_pass(_tcx:TyCtxt<tcx>,body:Body<tcx>){
        let @borrowed=borrowed_locals(body);
        let @predecessors=body.basic_blocks.predecessors().clone();
        let @stack:@TailState[]=[];
${notes(8,"for","(")}        for(let {v0:@bb,v1:@data} of body.basic_blocks.iter_enumerated()){
            if(@data.terminator.kind.tag===TerminatorKind.Return){
                let @used_after=DenseBitSet.new_empty<Local>(body.local_decls.length);
                @used_after.insert(RETURN_PLACE);
                @stack.push({block:@bb,@used_after});
            }
        }
        while(@stack.length){
            let @state=@stack[(@stack.length-1)>>>0];@stack.pop();
${notes(12,"if","scan_block")}            if(@scan_block(body,@state.block,@state.@used_after,@borrowed))continue;
${notes(12,"let","mut","first")}            let @first:BasicBlock|null=null;
            for(let @pred of @predecessors.at(@state.block)){
                let @terminator=body.basic_blocks.at(@pred).terminator;
                let kind=@terminator.kind;
                if(kind.tag===TerminatorKind.Goto){
                    let @target=kind.target;
                    debug_assert_eq(@target,@state.block);
                    if(@first===null)@first=@pred;
                    else @stack.push({block:@pred,@used_after:@state.@used_after.clone()});
                }
            }
${notes(12,"if","let","Some")}            if(@first!==null){
                let @pred=@first;
                @stack.push({block:@pred,@used_after:@state.@used_after});
            }
        }
    }
}
interface @TailState{block:BasicBlock;@used_after:DenseBitSet<Local>}

${notes(0,"fn","scan_block")}function @scan_block<tcx>(body:Body<tcx>,@block:BasicBlock,@used_after:DenseBitSet<Local>,@borrowed:DenseBitSet<Local>):ControlFlow<true>{
    let statements=body.basic_blocks.as_mut_preserves_cfg().at(@block).statements;
    for(let i=statements.length-1;i>=0;i--){
        let @statement=statements[i>>>0];if(!("kind" in @statement))throw TypeError();
        let kind=@statement.kind;
        switch(kind.tag){
${notes(12,"StatementKind","::","StorageLive")}            case StatementKind.StorageLive:
            case StatementKind.StorageDead:
            case StatementKind.Nop:break;
            case StatementKind.Assign:{
                let {first:@place,second:@rhs}=kind.Assign;
${notes(16,"if","place")}                if(@place.is_indirect_first_projection())return ControlFlow.Break(true);
${notes(16,"if","borrowed")}                if(@borrowed.contains(@place.local))return ControlFlow.Break(true);
${notes(16,"record_place_locals")}                @record_place_locals(@place,@used_after);
${notes(16,"process_rvalue")}                if(@process_rvalue(@rhs,@used_after))return ControlFlow.Break(true);
                break;
            }
            case StatementKind.SetDiscriminant:{
                if(!("place" in kind))throw TypeError();let @place=kind.place;
${notes(16,"if","place")}                if(@place.is_indirect_first_projection())return ControlFlow.Break(true);
${notes(16,"if","borrowed")}                if(@borrowed.contains(@place.local))return ControlFlow.Break(true);
                @record_place_locals(@place,@used_after);
                break;
            }
${notes(12,"_","=>")}            default:return ControlFlow.Break(true);
        }
    }
    return ControlFlow.Continue();
}
${notes(0,"fn","record_place_locals")}function @record_place_locals<tcx>(@place:Place<tcx>,@used_after:DenseBitSet<Local>){
    for(let @local of @place.as_ref().accessed_locals())@used_after.insert(@local);
}
${notes(0,"fn","process_rvalue")}function @process_rvalue<tcx>(@rvalue:Rvalue<tcx>,@used_after:DenseBitSet<Local>):ControlFlow<true>{
    if("Use" in @rvalue&&@rvalue.tag===Rvalue.Use){
        let @operand=@rvalue.Use[0];
        return @process_operand(@operand,@used_after);
    }
    if("Aggregate" in @rvalue&&@rvalue.tag===Rvalue.Aggregate){
        let @operands=@rvalue.Aggregate[1];
${notes(8,"for")}        for(let i=@operands.length-1;i>=0;i--){
            let @operand=@operands[i>>>0];
            if(@process_operand(@operand,@used_after))return ControlFlow.Break(true);
        }
        return ControlFlow.Continue();
    }
${notes(4,"ControlFlow","::","Break")}    return ControlFlow.Break(true);
}
${notes(0,"fn","process_operand")}function @process_operand<tcx>(@operand:Operand<tcx>,@used_after:DenseBitSet<Local>):ControlFlow<true>{
    let @place:Place<tcx>|null=null;
    if((@operand.tag===Operand.Copy||@operand.tag===Operand.Move)&&@operand.data.is_indirect_first_projection()){
${notes(8,"return")}        return ControlFlow.Break(true);
    }
    switch(@operand.tag){
        case Operand.Copy:
            @place=@operand.data;
${notes(12,"if","!")}            if(!@used_after.contains(@place.local))@operand.tag=Operand.Move;
            break;
        case Operand.Move:@place=@operand.data;break;
        case Operand.Constant:
        case Operand.RuntimeChecks:break;
    }
${notes(4,"record_place_locals")}    if(@place!==null)@record_place_locals(@place,@used_after);
    return ControlFlow.Continue();
}
`+notes(0);
}
