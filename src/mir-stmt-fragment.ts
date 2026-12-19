import {builderProjection} from "./mir-local-fragment";
import {projection,writeFragments} from "./projection";

export async function mirStmtFragment(input?:string){
  const {file,source,out,method}=await builderProjection("expr/stmt","./as_rvalue",
    ["self","TempLifetime","LintLevel","BlockAnd","BlockAndExtension","BlockFrame","Builder"],
    "region, LintLevel, BlockAnd, BlockFrame, BasicBlock, ExprId, Operand, Mutability, from_assign_op, unpack",input);
  method("stmt_expr","(block: BasicBlock, expr_id: ExprId, statement_scope: region.Scope | null): BlockAnd<void>",[
    "let this=self;let expr=&this.thir[expr_id];let expr_span=expr.span;let source_info=this.source_info(expr.span);match expr.kind{",
    "ExprKind::Scope{region_scope,hir_id,value}=>{this.in_scope((region_scope,source_info),LintLevel::Explicit(hir_id),|this|{this.push_coverage_point_for_expr(block,source_info,hir_id);this.stmt_expr(block,value,statement_scope)})}",
    "ExprKind::Assign{lhs,rhs}=>{","this.block_context.push(BlockFrame::SubExpr);",
    "let rhs=unpack!(block=this.as_local_rvalue(block,rhs));let lhs=unpack!(block=this.as_place(block,lhs));this.cfg.push_assign(block,source_info,lhs,rhs);","this.block_context.pop();block.unit()}",
    "ExprKind::AssignOp{op,lhs,rhs}=>{let lhs_ty=this.thir[lhs].ty;",
    "this.block_context.push(BlockFrame::SubExpr);let rhs=unpack!(block=this.as_local_operand(block,rhs));let lhs=unpack!(block=this.as_place(block,lhs));let result=unpack!(block=this.build_binary_op(block,op.into(),expr_span,lhs_ty,Operand::Copy(lhs),rhs));this.cfg.push_assign(block,source_info,lhs,result);this.block_context.pop();block.unit()}",
    "_=>{","let temp=unpack!(block=this.as_temp(block,TempLifetime{temp_lifetime:statement_scope,backwards_incompatible:None},expr_id,Mutability::Not));","block.unit()}}"
  ],`let expr = this.thir.exprs.get(expr_id);
let expr_span = expr.span;
let source_info = this.source_info(expr.span);
switch (expr.kind.tag) {
    case "Scope": {
        let {region_scope, hir_id, value} = expr.kind;
        return this.in_stmt_scope({region_scope, source_info}, LintLevel.Explicit(hir_id), () => {
            this.push_coverage_point_for_expr(block, source_info, hir_id);
            return this.stmt_expr(block, value, statement_scope);
        });
    }
    case "Assign": {
        this.block_context.push(BlockFrame.SubExpr);
        let rhs = unpack(b => block = b, this.as_local_rvalue(block, expr.kind.rhs));
        let left = this.as_place(block, expr.kind.lhs);
        block = left.block;
        let lhs = left.value;
        this.cfg.push_assign(block, source_info, lhs, rhs);
        this.block_context.pop();
        return BlockAnd.unit(block);
    }
    case "AssignOp": {
        let lhs_ty = this.thir.exprs.get(expr.kind.lhs).ty;
        this.block_context.push(BlockFrame.SubExpr);
        let rhs = unpack(b => block = b, this.as_local_operand(block, expr.kind.rhs));
        let left = this.as_place(block, expr.kind.lhs);
        block = left.block;
        let lhs = left.value;
        let result = unpack(b => block = b, this.build_binary_op(
            block, from_assign_op(expr.kind.op), expr_span, lhs_ty, Operand.Copy(lhs), rhs,
        ));
        this.cfg.push_assign(block, source_info, lhs, result);
        this.block_context.pop();
        return BlockAnd.unit(block);
    }
    default: {
        let temp = unpack(b => block = b, this.as_temp(
            block, { temp_lifetime: statement_scope, backwards_incompatible: null }, expr_id, Mutability.Not,
        ));
        return BlockAnd.unit(block);
    }
}`);
  source.push("}");
  out.push("}");
  return projection(file,source,out);
}
if(import.meta.main)await writeFragments([await mirStmtFragment()]);
