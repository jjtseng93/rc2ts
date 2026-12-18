import { Argument, BlockAnd, LintLevel, unpack, Place, BasicBlock, ExprId, CallSource } from "../../../../../src/mir-builder";
import { Builder as Base } from "./as_operand.partial";

export class Builder<tcx> extends Base<tcx> {
    expr_into_dest(destination: Place<tcx>, block: BasicBlock, expr_id: ExprId): BlockAnd<void> {
        let self = this;
        let expr = self.thir.exprs.get(expr_id);
        let expr_span = expr.span;
        let source_info = this.source_info(expr_span);
        switch (expr.kind.tag) {
            case "Scope": {
                let { region_scope, hir_id, value } = expr.kind;
                let region = { region_scope, source_info };
                return this.in_scope(region, LintLevel.Explicit(hir_id), () => {
                    this.push_coverage_point_for_expr(block, source_info, hir_id);
                    return this.expr_into_dest(destination, block, value);
                });
            }
            case "Block": {
                let { block: ast_block } = expr.kind;
                return this.ast_block(destination, block, ast_block, source_info);
            }
            case "Call": {
                let { fun, args, from_hir_call, fn_span } = expr.kind;
                let func = unpack(b => block = b, this.as_local_operand(block, fun));
                let operands = args.map(arg => new Argument(
                    unpack(b => block = b, this.as_local_call_operand(block, arg)),
                    this.thir.exprs.get(arg).span,
                ));
                let success = this.cfg.start_new_block();
                this.record_operands_moved(operands);
                this.cfg.terminate(block, source_info, {
                    tag: "Call", func, args: operands,
                    unwind: { tag: "Continue" },
                    destination, target: success,
                    call_source: from_hir_call ? CallSource.Normal : CallSource.OverloadedOperator,
                    fn_span,
                });
                this.diverge_from(block);
                return BlockAnd.unit(success);
            }
            default: throw SyntaxError();
        }
    }
}
