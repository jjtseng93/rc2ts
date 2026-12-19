import { Argument, BlockAnd, LintLevel, unpack, Place, BasicBlock, ExprId, CallSource, TerminatorKind, LogicalOp, DeclareLetBindings, Rvalue, WithRetag } from "../../../../../src/mir-builder";
import { Builder as Base } from "../block.partial";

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
            case "If": {
                let {cond, then, else_opt} = expr.kind;
                let then_span = this.thir.exprs.get(then).span;
                let condition_scope = this.local_scope();
                let [true_block, false_block] = this.lower_if_condition(block, cond, {
                    temp_scope_override: condition_scope,
                    variable_source_info: this.source_info(then_span),
                    declare_let_bindings: DeclareLetBindings.LetNotPermitted,
                });
                true_block = this.expr_into_dest(destination, true_block, then).block;
                if (else_opt !== null) {
                    let else_expr = else_opt;
                    false_block = this.expr_into_dest(destination, false_block, else_expr).block;
                }
                let join_block = this.cfg.start_new_block();
                this.cfg.goto(true_block, source_info, join_block);
                this.cfg.goto(false_block, source_info, join_block);
                return BlockAnd.unit(join_block);
            }
            case "LogicalOp": {
                let {op, lhs, rhs} = expr.kind;
                let condition_scope = this.local_scope();
                let source_info = this.source_info(expr.span);
                let [true_block, false_block] = this.lower_if_condition(block, lhs, {
                    temp_scope_override: condition_scope,
                    variable_source_info: source_info,
                    declare_let_bindings: DeclareLetBindings.LetNotPermitted,
                });
                let [short_circuit_block, short_circuit_value, continue_block] = op === LogicalOp.And
                    ? [false_block, false, true_block] as const
                    : [true_block, true, false_block] as const;
                this.cfg.push_assign_constant(short_circuit_block, source_info, destination, {
                    span: expr.span, user_ty: null, const_: {ty: "bool", value: String(short_circuit_value)},
                });
                let rhs_block = this.expr_into_dest(destination, continue_block, rhs).block;
                let join_block = this.cfg.start_new_block();
                this.cfg.goto(rhs_block, source_info, join_block);
                this.cfg.goto(short_circuit_block, source_info, join_block);
                return BlockAnd.unit(join_block);
            }
            case "Loop": {
                let {body} = expr.kind;
                let loop_block = this.cfg.start_new_block();
                this.cfg.goto(block, source_info, loop_block);
                let body_block = this.cfg.start_new_block();
                this.cfg.goto(loop_block, source_info, body_block);
                let exit = this.cfg.start_new_block();
                this.enterLoop(loop_block, exit, destination);
                let tmp = this.temp("()", expr_span);
                let body_block_end = this.expr_into_dest(tmp, body_block, body).block;
                this.cfg.goto(body_block_end, source_info, loop_block);
                this.leaveLoop();
                return BlockAnd.unit(exit);
            }

            case "Return": case "Continue": case "Break":
                return this.exitScope(expr.kind, block, source_info);
            case "Call": {
                let { fun, args, from_hir_call, fn_span } = expr.kind;
                if (expr.kind.ty === "$unreachable") return this.unreachable(block, source_info);
                let func = unpack(b => block = b, this.as_local_operand(block, fun));
                let operands = args.map(arg => new Argument(
                    unpack(b => block = b, this.as_local_call_operand(block, arg)),
                    this.thir.exprs.get(arg).span,
                ));
                let success = this.cfg.start_new_block();
                this.record_operands_moved(operands);
                this.cfg.terminate(block, source_info, TerminatorKind.Call({
                    func, args: operands,
                    unwind: { tag: "Continue" },
                    destination, target: success,
                    call_source: from_hir_call ? CallSource.Normal : CallSource.OverloadedOperator,
                    fn_span,
                }));
                this.diverge_from(block);
                return BlockAnd.unit(success);
            }
            case "Assign": case "AssignOp": {
                block = this.stmt_expr(block, expr_id, null).block;
                return BlockAnd.unit(block);
            }
            case "VarRef": {
                let left = this.as_place(block, expr_id);
                block = left.block;
                let place = left.value;
                let rvalue = Rvalue.Use(this.consume_by_copy_or_move(place), WithRetag.Yes);
                this.cfg.push_assign(block, source_info, destination, rvalue);
                return BlockAnd.unit(block);
            }
            case "Unary": case "Binary": case "Tuple": case "Literal": case "ZstLiteral": {
                let rvalue = unpack(b => block = b, this.as_local_rvalue(block, expr_id));
                this.cfg.push_assign(block, source_info, destination, rvalue);
                return BlockAnd.unit(block);
            }
        }
    }
}
