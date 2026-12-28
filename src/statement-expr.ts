// A statement can evaluate its RHS into a different block. Preserve the
// unpack! assignment before evaluating the next argument or destination.
import {read} from "./choice-head";
import type {Row} from "./item-syntax";
import {statementInputs} from "./statement-inputs";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import {visitorSource} from "./visitor-source";

function parse(row:Row){
  const a=read(row,`
impl<'a, '@tcx> Builder<'a, '@tcx> {
    pub(crate) fn @stmt_expr(
        &mut self,
        mut block: BasicBlock,
        @expr_id: ExprId,
        @statement_scope: Option<region::Scope>,
    ) -> BlockAnd<()> {
        let this = self;
        let @expr = &this.thir[@expr_id];
        let @expr_span = @expr.span;
        let source_info = this.source_info(@expr.span);
        match @expr.kind {
            ExprKind::Scope { region_scope, hir_id, value } => {
                this.in_scope((region_scope, source_info), LintLevel::Explicit(hir_id), |this| {
                    this.push_coverage_point_for_expr(block, source_info, hir_id);
                    this.@stmt_expr(block, value, @statement_scope)
                })
            }
            ExprKind::Assign { lhs, rhs } => {
                let @lhs_expr = &this.thir[lhs];
                debug!(@@fmt_assign, @expr);
                this.block_context.push(BlockFrame::SubExpr);
                if @lhs_expr.ty.needs_drop(this.tcx, this.typing_env()) {
                    let rhs = unpack!(block = this.as_local_rvalue(block, rhs));
                    let lhs = unpack!(block = this.as_place(block, lhs));
                    block =
                        this.build_drop_and_replace(block, @lhs_expr.span, lhs, rhs).into_block();
                } else {
                    let rhs = unpack!(block = this.as_local_rvalue(block, rhs));
                    let lhs = unpack!(block = this.as_place(block, lhs));
                    this.cfg.push_assign(block, source_info, lhs, rhs);
                }
                this.block_context.pop();
                block.unit()
            }
            ExprKind::AssignOp { op, lhs, rhs } => {
                let @lhs_ty = this.thir[lhs].ty;
                debug!(@@fmt_op, @expr);
                this.block_context.push(BlockFrame::SubExpr);
                let rhs = unpack!(block = this.as_local_operand(block, rhs));
                let lhs = unpack!(block = this.as_place(block, lhs));
                let @result = unpack!(
                    block = this.build_binary_op(
                        block,
                        op.into(),
                        @expr_span,
                        @lhs_ty,
                        Operand::Copy(lhs),
                        rhs
                    )
                );
                this.cfg.push_assign(block, source_info, lhs, @result);
                this.block_context.pop();
                block.unit()
            }
            ExprKind::Continue { label } => {
                this.break_scope(block, None, BreakableTarget::Continue(label), source_info)
            }
            ExprKind::Break { label, value } => {
                this.break_scope(block, value, BreakableTarget::Break(label), source_info)
            }
            ExprKind::ConstContinue { label, value } => {
                this.break_const_continuable_scope(block, value, label, source_info)
            }
            ExprKind::Return { value } => {
                this.break_scope(block, value, BreakableTarget::Return, source_info)
            }
            ExprKind::Become { value } => {
                let v = &this.thir[value];
                let ExprKind::Scope { value, hir_id, region_scope } = v.kind else {
                    span_bug!(v.span, "\`thir_check_tail_calls\` should have disallowed this {v:?}")
                };
                let v = &this.thir[value];
                let ExprKind::Call { ref args, fun, fn_span, .. } = v.kind else {
                    span_bug!(v.span, "\`thir_check_tail_calls\` should have disallowed this {v:?}")
                };
                this.in_scope((region_scope, source_info), LintLevel::Explicit(hir_id), |this| {
                    let fun = unpack!(block = this.as_local_operand(block, fun));
                    let args: Box<[_]> = args
                        .into_iter()
                        .copied()
                        .map(|arg| Spanned {
                            node: unpack!(block = this.as_local_call_operand(block, arg)),
                            span: this.thir.exprs[arg].span,
                        })
                        .collect();
                    this.record_operands_moved(&args);
                    debug!(@@fmt_tail, fn_span);
                    unpack!(block = this.break_for_tail_call(block, &args, source_info));
                    this.cfg.terminate(
                        block,
                        source_info,
                        TerminatorKind::TailCall { func: fun, args, fn_span },
                    );
                    this.cfg.start_new_block().unit()
                })
            }
            _ => {
                assert!(
                    @statement_scope.is_some(),
                    @@msg,
                );
                let @adjusted_span = if let ExprKind::Block { block } = @expr.kind
                    && let Some(@tail_ex) = this.thir[block].expr
                {
                    let mut @expr = &this.thir[@tail_ex];
                    loop {
                        match @expr.kind {
                            ExprKind::Block { block }
                                if let Some(@nested_expr) = this.thir[block].expr =>
                            {
                                @expr = &this.thir[@nested_expr];
                            }
                            ExprKind::Scope { value: @nested_expr, .. } => {
                                @expr = &this.thir[@nested_expr];
                            }
                            _ => break,
                        }
                    }
                    this.block_context.push(BlockFrame::TailExpr {
                        info: BlockTailInfo { tail_result_is_ignored: true, span: @expr.span },
                    });
                    Some(@expr.span)
                } else {
                    None
                };
                let @temp = unpack!(
                    block = this.as_temp(
                        block,
                        TempLifetime {
                            temp_lifetime: @statement_scope,
                            backwards_incompatible: None
                        },
                        @expr_id,
                        Mutability::Not
                    )
                );
                if let Some(span) = @adjusted_span {
                    this.local_decls[@temp].source_info.span = span;
                    this.block_context.pop();
                }
                block.unit()
            }
        }
    }
}
`);
  const reserved=new Set(("block value hir_id region_scope lhs rhs lhs_ rhs_ label op v fun fun_ args args_ arg node call span source_info fn_span "+
    "self this constructor prototype debug as_temp block_context cfg thir tcx_ as_place break_scope source_info FnOnce Spanned JSON span_bug").split(" "));
  for(const [key,[v]] of Object.entries(a)){
    if(key.startsWith("fmt_"))need(/^"[^"\\]*\{:\?\}[^"\\]*"$/.test(v),"one debug placeholder");
    else if(key!=="msg"){
      need(!reserved.has(typeName(v)),"statement binding");reserved.add(v);
    }
  }
  const message=a.msg[0].replace(/\\\r?\n[ \t]*/g,"");
  need(/^"[^"\\{}]*"$/.test(message),"statement assertion text");
  return {a,message};
}

export function stmtExpr(tokens:Row,get:()=>RecordIndex){
  if(!["BlockFrame","BreakableTarget","ExprKind","build_drop_and_replace","break_for_tail_call"].every(t=>tokens.includes(t)))return;
  const {a,d,notes,emit,message}=visitorSource(tokens,parse);
  const api=statementInputs(get(),d,a);
  return `${notes(0,"use")}import { region, TempLifetime, BasicBlock, BlockAnd, BlockFrame, BlockTailInfo, BuilderState } from "${api}";
import { ExprKind, ExprId, Operand, TerminatorKind, Spanned, Mutability, BreakableTarget, LintLevel, from_assign_op, assert } from "${api}";
import { FnOnce } from "@rc2ts/mir";
import { debug, span_bug } from "@rc2ts/host";

`+emit`export abstract class Builder<@tcx> extends BuilderState<@tcx> {
    public @stmt_expr(
        block: BasicBlock,
        @expr_id: ExprId,
        @statement_scope: region.Scope|null,
    ): BlockAnd<void> {
${notes(8,"let","expr")}        let @expr = this.thir.at(@expr_id);
        let @expr_span = @expr.span;
        let source_info = this.source_info(@expr.span);
        switch(@expr.kind.tag) {
            case ExprKind.Scope: {
                let {region_scope,hir_id,value} = @expr.kind;
                return this.in_scope([region_scope,source_info], LintLevel.Explicit(hir_id), FnOnce({stmt:self=>{
                    self.push_coverage_point_for_expr(block, source_info, hir_id);
                    return self.@stmt_expr(block, value, @statement_scope);
                }}));
            }
            case ExprKind.Assign: {
                let {lhs,rhs}=@expr.kind;
                let @lhs_expr=this.thir.at(lhs);
${notes(16,"debug")}                debug(${a.fmt_assign[0]})?.([@expr]);
                this.block_context.push(BlockFrame.SubExpr);
${notes(16,"if","lhs_expr")}                if(@lhs_expr.ty.needs_drop(this.tcx,this.typing_env())){
                    let rhs_; ({block,value:rhs_}=this.as_local_rvalue(block, rhs));
                    let lhs_; ({block,value:lhs_}=this.as_place(block, lhs));
                    block = this.build_drop_and_replace(block, @lhs_expr.span, lhs_, rhs_).block;
                }else{
                    let rhs_; ({block,value:rhs_}=this.as_local_rvalue(block, rhs));
                    let lhs_; ({block,value:lhs_}=this.as_place(block, lhs));
                    this.cfg.push_assign(block, source_info, lhs_, rhs_);
                }
                this.block_context.pop();
                return BlockAnd.unit(block);
            }
            case ExprKind.AssignOp: {
                let {op,lhs,rhs}=@expr.kind;
                let @lhs_ty=this.thir.at(lhs).ty;
${notes(16,"debug")}                debug(${a.fmt_op[0]})?.([@expr]);
                this.block_context.push(BlockFrame.SubExpr);
${notes(16,"let","rhs","=","unpack")}                let rhs_; ({block,value:rhs_}=this.as_local_operand(block, rhs));
                let lhs_; ({block,value:lhs_}=this.as_place(block, lhs));
${notes(16,"let","result")}                let @result; ({block,value:@result}=this.build_binary_op(
                    block,from_assign_op(op),@expr_span,@lhs_ty,Operand.Copy(lhs_),rhs_
                ));
                this.cfg.push_assign(block,source_info,lhs_,@result);
                this.block_context.pop();
                return BlockAnd.unit(block);
            }
            case ExprKind.Continue:{
                let {label}=@expr.kind;
                return this.break_scope(block, null, BreakableTarget.Continue(label), source_info);
            }
            case ExprKind.Break:{
                let {label,value}=@expr.kind;
                return this.break_scope(block, value, BreakableTarget.Break(label), source_info);
            }
            case ExprKind.ConstContinue:{
                let {label,value}=@expr.kind;
                return this.break_const_continuable_scope(block, value, label, source_info);
            }
            case ExprKind.Return:{
                let {value}=@expr.kind;
                return this.break_scope(block, value, BreakableTarget.Return, source_info);
            }
            case ExprKind.Become:{
                let v=this.thir.at(@expr.kind.value);
                if(v.kind.tag!==ExprKind.Scope)span_bug(v.span,"\`thir_check_tail_calls\` should have disallowed this "+JSON.stringify(v));
                let {value,hir_id,region_scope}=v.kind;
                let call=this.thir.at(value);
                if(call.kind.tag!==ExprKind.Call)span_bug(call.span,"\`thir_check_tail_calls\` should have disallowed this "+JSON.stringify(call));
                let {args,fun,fn_span}=call.kind;
                return this.in_scope([region_scope,source_info], LintLevel.Explicit(hir_id),FnOnce({tail:self=>{
                    let fun_; ({block,value:fun_}=self.as_local_operand(block,fun));
                    let args_ = args.map(arg=>{
                        let node; ({block,value:node}=self.as_local_call_operand(block,arg));
                        return Spanned({node,span:self.thir.at(arg).span});
                    });
                    self.record_operands_moved(args_);
                    debug(${a.fmt_tail[0]})?.([fn_span]);
                    block=self.break_for_tail_call(block,args_,source_info).block;
                    self.cfg.terminate(block,source_info,TerminatorKind.TailCall({func:fun_,args:args_,fn_span}));
                    return BlockAnd.unit(self.cfg.start_new_block());
                }}));
            }
            default:{
                assert(@statement_scope!==null,${message});
${notes(16,"let","adjusted_span")}                let @adjusted_span=null;
                let @tail_ex=@expr.kind.tag===ExprKind.Block?this.thir.block(@expr.kind.block).expr:null;
                if(@tail_ex!==null){
                    let @expr=this.thir.at(@tail_ex);
                    while(true){
                        if(@expr.kind.tag===ExprKind.Block){
                            let @nested_expr=this.thir.block(@expr.kind.block).expr;
                            if(@nested_expr===null)break;
                            @expr=this.thir.at(@nested_expr);
                        }else if(@expr.kind.tag===ExprKind.Scope){
                            let {value:@nested_expr}=@expr.kind;
                            @expr=this.thir.at(@nested_expr);
                        }else break;
                    }
                    this.block_context.push(BlockFrame.TailExpr({
                        info:BlockTailInfo({tail_result_is_ignored:true,span:@expr.span}),
                    }));
                    @adjusted_span=@expr.span;
                }
                let @temp; ({block,value:@temp}=this.as_temp(
                    block,
                    {temp_lifetime:@statement_scope,backwards_incompatible:null},
                    @expr_id,Mutability.Not
                ));
                if(@adjusted_span!==null){
                    this.local_decls.at(@temp).source_info.span=@adjusted_span;
                    this.block_context.pop();
                }
                return BlockAnd.unit(block);
            }
        }
    }
}
${notes(0)}`;
}
