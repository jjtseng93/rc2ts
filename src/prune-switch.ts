import {distinct} from "./expansion-bridge";
import {read} from "./choice-head";
import type {RecordIndex} from "./record-index";
import type {Row} from "./item-syntax";
import {visitorSource} from "./visitor-source";
import {pruneInputs} from "./prune-inputs";

function parse(row:Row){
  const a=read(row,`
pub(super) struct @UnreachablePropagation;
impl crate::MirPass<'_> for @UnreachablePropagation {
    fn policy(&self, ctx: &crate::PassCtx<'_>) -> PassPolicy {
        PassPolicy::optional(ctx.mir_opt_level() >= @@threshold)
    }
    fn run_pass<'tcx>(&self, tcx: TyCtxt<'tcx>, body: &mut Body<'tcx>) {
        let mut @patch = MirPatch::new(body);
        let mut @unreachable_blocks = FxHashSet::default();
        for (bb, @bb_data) in traversal::postorder(body) {
            let terminator = &@bb_data.terminator;
            let @is_unreachable = match &terminator.kind {
                TerminatorKind::Unreachable => true,
                TerminatorKind::Goto { target, .. } if @unreachable_blocks.contains(target) => {
                    @patch.patch_terminator(bb, TerminatorKind::Unreachable);
                    true
                }
                TerminatorKind::SwitchInt { .. } => {
                    @remove_successors_from_switch(tcx, bb, body, &mut @patch, |bb| {
                        @unreachable_blocks.contains(&bb)
                    })
                }
                _ => false,
            };
            if @is_unreachable {
                @unreachable_blocks.insert(bb);
            }
        }
        @patch.apply(body);
        #[allow(rustc::potential_query_instability)]
        for bb in @unreachable_blocks {
            body.basic_blocks_mut()[bb].statements.clear();
        }
    }
}
pub(crate) fn @remove_successors_from_switch<'tcx>(
    tcx: TyCtxt<'tcx>,
    bb: BasicBlock,
    body: &Body<'tcx>,
    @patch: &mut MirPatch<'tcx>,
    @is_unreachable_block: impl Fn(BasicBlock) -> bool,
) -> bool {
    let terminator = &body.basic_blocks[bb].terminator;
    let TerminatorKind::SwitchInt { discr, targets } = &terminator.kind else { bug!() };
    let source_info = terminator.source_info;
    let @location = body.terminator_loc(bb);
    let @discr_ty = discr.ty(body, tcx);
    let @discr_size = Size::from_bits(match @discr_ty.kind() {
        ty::Uint(uint) => uint.normalize(tcx.sess.target.pointer_width).bit_width().unwrap(),
        ty::Int(int) => int.normalize(tcx.sess.target.pointer_width).bit_width().unwrap(),
        ty::Char => 32,
        ty::Bool => 8,
        other => bug!("unhandled type: {:?}", other),
    });
    let mut @add_assumption = |@binop, value| {
        let local = @patch.new_temp(tcx.types.bool, source_info.span);
        let value = Operand::Constant(Box::new(ConstOperand {
            span: source_info.span,
            user_ty: None,
            const_: Const::from_scalar(tcx, Scalar::from_uint(value, @discr_size), @discr_ty),
        }));
        let @cmp = Rvalue::BinaryOp(@binop, Box::new((discr.to_copy(), value)));
        @patch.add_assign(@location, local.into(), @cmp);
        let @assume = NonDivergingIntrinsic::Assume(Operand::Move(local.into()));
        @patch.add_statement(@location, StatementKind::Intrinsic(Box::new(@assume)));
    };
    let otherwise = targets.otherwise();
    let @otherwise_unreachable = @is_unreachable_block(otherwise);
    let @reachable_iter = targets.iter().filter(|&(value, bb)| {
        let @is_unreachable = @is_unreachable_block(bb);
        if @is_unreachable && !@otherwise_unreachable {
            @add_assumption(BinOp::Ne, value);
        }
        !@is_unreachable
    });
    let @new_targets = SwitchTargets::new(@reachable_iter, otherwise);
    let @num_targets = @new_targets.all_targets().len();
    let @fully_unreachable = @num_targets == 1 && @otherwise_unreachable;
    let terminator = match (@num_targets, @otherwise_unreachable) {
        (1, true) => TerminatorKind::Unreachable,
        (1, false) => TerminatorKind::goto(otherwise),
        (2, true) => {
            let (value, target) = @new_targets.iter().next().unwrap();
            @add_assumption(BinOp::Eq, value);
            TerminatorKind::goto(target)
        }
        _ if @num_targets == targets.all_targets().len() => {
            return false;
        }
        _ => TerminatorKind::SwitchInt { discr: discr.clone(), targets: @new_targets },
    };
    @patch.patch_terminator(bb, terminator);
    @fully_unreachable
}
`);
  if(!/^\d+$/.test(a.threshold[0])||Number(a.threshold[0])>Number.MAX_SAFE_INTEGER)throw SyntaxError("invalid MIR optimization level");
  const {threshold,...names}=a;
  distinct([...Object.values(names).flat(),..."tcx bb ctx body terminator discr targets source_info kind bits value target local otherwise term".split(" ")]);
  return {a};
}

export function branchRemoval(tokens:Row,open?:()=>RecordIndex){
  if(!open||!["SwitchInt","from_uint","all_targets","BinaryOp","Assume","postorder"].every(k=>tokens.includes(k)))return;
  const {a,emit,notes,d}=visitorSource(tokens,parse);
  const {api,patchPath}=pruneInputs(open(),d);
  return emit`${notes(0,"use")}import {Size,FxHashSet,Scalar,bool,Body,Block,BasicBlock,TerminatorKind,Const,SwitchTargets,
    Rvalue,StatementKind,NonDivergingIntrinsic,Operand,BinOp,Box,None,TyCtxt,bug,traversal,Place,width} from "${api}";
import * as crate from ".";
import {PassPolicy} from ".";
import {MirPatch} from "${patchPath}";

export class @UnreachablePropagation<tcx> extends crate.MirPass<tcx,Body<tcx>> {
    readonly type_name="@UnreachablePropagation";
${notes(4,"fn","policy")}    policy(ctx:crate.PassCtx<unknown>):PassPolicy {
${notes(8,"PassPolicy","::","optional")}        return PassPolicy.optional(ctx.mir_opt_level()>=${String(Number(a.threshold[0]))})
    }
    run_pass(tcx:TyCtxt<tcx>,body:Body<tcx>){
        let @patch=MirPatch.new(body)
        let @unreachable_blocks=new FxHashSet<BasicBlock>()
        for(let [bb,@bb_data] of traversal.postorder<tcx,Block<tcx>,BasicBlock>(body)){
            let terminator=@bb_data.terminator;
            let @is_unreachable=false;
            switch(terminator.kind.tag){
                case "Unreachable": @is_unreachable=true;break;
${notes(16,"TerminatorKind","::","Goto")}                case "Goto": if(@unreachable_blocks.has(terminator.kind.target)){
                    @patch.patch_terminator(bb,TerminatorKind.Unreachable);
                    @is_unreachable=true;
                }break;
${notes(16,"TerminatorKind","::","SwitchInt")}                case "SwitchInt":
                    @is_unreachable=@remove_successors_from_switch(tcx,bb,body,@patch,bb=>@unreachable_blocks.has(bb));
            }
            if(@is_unreachable){
                @unreachable_blocks.add(bb)
            }
        }
        @patch.apply(body);
${notes(8,"for","bb","in")}        for(let bb of @unreachable_blocks){
            body.basic_blocks_mut()[bb>>>0].statements.length=0;
        }
    }
}
${notes(0,"fn","remove_successors_from_switch")}export function @remove_successors_from_switch<tcx>(
    tcx:TyCtxt<tcx>,bb:BasicBlock,body:Body<tcx>,@patch:MirPatch<tcx>,
    @is_unreachable_block:(bb:BasicBlock)=>bool
):bool{
    let terminator=body.basic_blocks.at(bb).terminator;
    if(terminator.kind.tag!=="SwitchInt")return bug("impossible case reached")
    let {discr,targets}=terminator.kind;
    let source_info=terminator.source_info;
    let @location=body.terminator_loc(bb);
${notes(4,"let","discr_ty")}    let @discr_ty=discr.ty(body,tcx);
    let kind=@discr_ty.kind();
    let @discr_size=Size.from_bits(
        kind.tag==="Uint"?kind.uint.normalize(tcx.sess.target.pointer_width).bit_width().unwrap():
        kind.tag==="Int"?kind.int.normalize(tcx.sess.target.pointer_width).bit_width().unwrap():
        kind.tag==="Char"?32n:
        kind.tag==="Bool"?8n:
    bug("unhandled type: {:?}",kind.debug()))
    let @add_assumption=(@binop:BinOp,bits:bigint)=>{
        let local=@patch.new_temp(tcx.types.bool,source_info.span);
        let value=Operand.Constant<tcx>(Box.new({
            span:source_info.span,
            user_ty:None,
            const_:Const.from_scalar(tcx,Scalar.from_uint({into:()=>bits},width(@discr_size)),@discr_ty),
        }));
        let @cmp=Rvalue.BinaryOp<tcx>(@binop,Box.new([discr.to_copy(),value]));
        @patch.add_assign(@location,Place.from(local),@cmp);
        let @assume=NonDivergingIntrinsic.Assume<tcx>(Operand.Move(Place.from(local)));
        @patch.add_statement(@location,StatementKind.Intrinsic(Box.new(@assume)));
    };
    let otherwise=targets.otherwise();
    let @otherwise_unreachable=@is_unreachable_block(otherwise);
    let @reachable_iter=targets.iter().filter(({v:value,t:bb})=>{
        let @is_unreachable=@is_unreachable_block(bb);
${notes(8,"if","is_unreachable","&&")}        if(@is_unreachable&&!@otherwise_unreachable){
            @add_assumption(BinOp.Ne,value)
        }
        return !@is_unreachable
    });
    let @new_targets=SwitchTargets.new(@reachable_iter,otherwise);
    let @num_targets=@new_targets.all_targets().len();
    let @fully_unreachable=@num_targets==1&&@otherwise_unreachable;
    let term:TerminatorKind<tcx>;
${notes(4,"(","1",",","true",")")}    if(@num_targets==1)term=@otherwise_unreachable?TerminatorKind.Unreachable:TerminatorKind.goto(otherwise);
${notes(4,"(","2",",","true",")")}    else if(@num_targets==2&&@otherwise_unreachable){
        let {v:value,t:target}=@new_targets.iter().next().unwrap();
        @add_assumption(BinOp.Eq,value)
        term=TerminatorKind.goto(target)
    }
${notes(4,"_","if","num_targets")}    else if(@num_targets==targets.all_targets().len()){
        return false;
    }
    else term=TerminatorKind.SwitchInt({discr:discr.clone(),targets:@new_targets});
    @patch.patch_terminator(bb,term);
    return @fully_unreachable
}
${notes(0)}`;
}
