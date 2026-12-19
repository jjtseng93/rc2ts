import { Scope, Span, OutsideGuard, ScheduleDrops, LintLevel, BlockAnd, BlockFrame, BasicBlock, BlockId, ExprId, StmtId, Place, SourceInfo } from "../../../../src/mir-builder";
import { Builder as Base } from "./matches/mod.partial";

export abstract class Builder<tcx> extends Base<tcx> {
    ast_block(destination: Place<tcx>, block: BasicBlock, ast_block: BlockId, source_info: SourceInfo): BlockAnd<void> {
        let self = this;
        let { region_scope, span, stmts, expr, targeted_by_break, safety_mode } = self.thir.blocks.get(ast_block);
        if (targeted_by_break || safety_mode.tag !== "Safe") throw SyntaxError("unsupported MIR block");
        return self.in_block_scope({region_scope, source_info}, LintLevel.Inherited, () => {
            return this.ast_block_stmts(destination, block, span, stmts, expr, region_scope);
        });
    }

    ast_block_stmts(destination: Place<tcx>, block: BasicBlock, span: Span, stmts: readonly StmtId[], expr: ExprId | null, region_scope: Scope): BlockAnd<void> {
        let self = this;
        let let_scope_stack: Scope[] = [];
        let outer_source_scope = this.source_scope;
        let source_info = this.source_info(span);
        for (let stmt of stmts) {
            let { kind } = this.thir.stmts.get(stmt);
            switch (kind.tag) {
                case "Expr": {
                    let {scope, expr} = kind;
                    this.block_context.push(BlockFrame.Statement({ignores_expr_result: true}));
                    let si = {region_scope: scope, source_info};
                    block = this.in_statement_scope(si, LintLevel.Inherited, () => {
                        return this.stmt_expr(block, expr, scope);
                    }).block;
                    break;
                }
                case "Let": {
                    let { remainder_scope, init_scope, pattern, initializer, hir_id, else_block } = kind;
                    if (else_block !== null) throw SyntaxError("let else");
                    let ignores_expr_result = pattern.kind.tag === "Wild";
                    this.block_context.push(BlockFrame.Statement({ignores_expr_result}));
                    this.push_scope(remainder_scope);
                    let_scope_stack.push(remainder_scope);
                    let remainder_span = kind.span;
                    let visibility_scope = this.new_source_scope(remainder_span, LintLevel.Inherited);
                    let lint_level = LintLevel.Explicit(hir_id);
                    if (initializer !== null) {
                        let init = initializer;
                        let initializer_span = this.thir.exprs.get(init).span;
                        let scope = {region_scope: init_scope, source_info};
                        block = this.in_init_scope(scope, lint_level, () => {
                            this.declare_bindings(visibility_scope, remainder_span, pattern, null, [null, initializer_span]);
                            return this.expr_into_pattern(block, pattern, init);
                        }).block;
                    } else {
                        let scope = {region_scope: init_scope, source_info};
                        this.in_decl_scope(scope, lint_level, () => {
                            this.declare_bindings(visibility_scope, remainder_span, pattern, null, null);
                            return BlockAnd.unit(block);
                        });
                        this.visit_primary_bindings(pattern, (node, span) => {
                            this.storage_live_binding(block, node, span, false, OutsideGuard, ScheduleDrops.Yes);
                            this.schedule_drop_for_binding(node, span, OutsideGuard);
                        });
                    }
                    this.source_scope = visibility_scope;
                    break;
                }
            }
            let popped = this.block_context.pop();
            if (popped === undefined || !BlockFrame.is_statement(popped)) throw Error();
        }
        if (expr !== null) {
            block = this.expr_into_dest(destination, block, expr).block;
        }
        for (let scope of let_scope_stack.reverse()) {
            block = this.pop_scope(scope, block).block;
        }
        this.source_scope = outer_source_scope;
        return BlockAnd.unit(block);
    }

}
