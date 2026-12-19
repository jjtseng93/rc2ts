import { TempLifetime, BlockAnd, LintLevel, BasicBlock, ExprId, Operand, Category, LocalInfo, NeedsTemporary, Mutability, Place } from "../../../../../src/mir-builder";
import { Builder as Base } from "../scope.partial";

export abstract class Builder<tcx> extends Base<tcx> {
    local_temp_lifetime(): TempLifetime {
        let local_scope = this.local_scope();
        return { temp_lifetime: local_scope, backwards_incompatible: null };
    }
    as_local_operand(block: BasicBlock, expr_id: ExprId): BlockAnd<Operand<tcx>> {
        return this.as_operand(block, this.local_temp_lifetime(), expr_id, LocalInfo.Boring, NeedsTemporary.Maybe);
    }
    as_local_call_operand(block: BasicBlock, expr: ExprId): BlockAnd<Operand<tcx>> {
        return this.as_call_operand(block, this.local_temp_lifetime(), expr);
    }
    as_operand(block: BasicBlock, scope: TempLifetime, expr_id: ExprId, local_info: LocalInfo<tcx>, needs_temporary: NeedsTemporary): BlockAnd<Operand<tcx>> {
        let expr = this.thir.exprs.get(expr_id);
        if (expr.kind.tag === "Scope") {
            let { region_scope, hir_id, value } = expr.kind;
            let source_info = this.source_info(expr.span);
            let region = { region_scope, source_info };
            return this.in_as_operand_scope(region, LintLevel.Explicit(hir_id), () => {
                this.push_coverage_point_for_expr(block, source_info, hir_id);
                return this.as_operand(block, scope, value, local_info, needs_temporary);
            });
        }
        let category = Category.of(expr.kind);
        if (category === Category.Constant) {
            let constant = this.as_constant(expr);
            return BlockAnd.and(block, Operand.Constant(constant));
        }
        let temp = this.as_temp(block, scope, expr_id, Mutability.Mut);
        block = temp.block;
        let operand = temp.value;
        return BlockAnd.and(block, Operand.Move(Place.from(operand)));
    }
    as_call_operand(block: BasicBlock, scope: TempLifetime, expr_id: ExprId): BlockAnd<Operand<tcx>> {
        let expr = this.thir.exprs.get(expr_id);
        if (expr.kind.tag === "Scope") {
            let { region_scope, hir_id, value } = expr.kind;
            let source_info = this.source_info(expr.span);
            let region = { region_scope, source_info };
            return this.in_as_call_operand_scope(region, LintLevel.Explicit(hir_id), () => {
                this.push_coverage_point_for_expr(block, source_info, hir_id);
                return this.as_call_operand(block, scope, value);
            });
        }
        return this.as_operand(block, scope, expr_id, LocalInfo.Boring, NeedsTemporary.Maybe);
    }
}
