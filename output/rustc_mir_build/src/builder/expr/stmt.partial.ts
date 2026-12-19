import { region, LintLevel, BlockAnd, BlockFrame, BasicBlock, ExprId, Operand, Mutability, from_assign_op, unpack } from "../../../../../src/mir-builder";
import { Builder as Base } from "./as_rvalue.partial";

export abstract class Builder<tcx> extends Base<tcx> {
    stmt_expr(block: BasicBlock, expr_id: ExprId, statement_scope: region.Scope | null): BlockAnd<void> {
        let self = this;
        let expr = this.thir.exprs.get(expr_id);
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
        }
    }

}
