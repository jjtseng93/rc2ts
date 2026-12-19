import { hir, region, BlockId, BlockSafety, Box, StmtId, StmtKind, Base, invalid, Span } from "../../../../../src/thir-cx";

export abstract class ThirBuildCx<tcx> extends Base<tcx> {
    mirror_block(block: hir.Block<tcx>): BlockId {
        let self = this;
        let stmts = self.mirror_stmts(block.hir_id.local_id, block.stmts);
        let block_ = {
            targeted_by_break: block.targeted_by_break,
            region_scope: region.Scope({ local_id: block.hir_id.local_id, data: region.ScopeData.Node }),
            span: block.span, stmts,
            expr: block.expr ? self.mirror_expr(block.expr) : null,
            safety_mode: block.rules.tag === hir.BlockCheckMode.DefaultBlock.tag ? BlockSafety.Safe
                : block.rules.source === hir.UnsafeSource.CompilerGenerated ? BlockSafety.BuiltinUnsafe
                : block.rules.source === hir.UnsafeSource.UserProvided ? BlockSafety.ExplicitUnsafe(block.hir_id) : invalid(),
        };
        return self.thir.blocks.push(block_);
    }

    mirror_stmts(block_id: hir.ItemLocalId, stmts: readonly hir.Stmt<tcx>[]): Box<[StmtId]> {
        let self = this;
        return stmts.flatMap((stmt, index) => {
            let hir_id = stmt.hir_id;
            switch (stmt.kind.tag) {
                case "Expr": case "Semi": {
                    let expr = stmt.kind.statement;
                    let stmt_ = {
                        kind: StmtKind.Expr({
                            scope: region.Scope({ local_id: hir_id.local_id, data: region.ScopeData.Node }),
                            expr: self.mirror_expr(expr),
                        }),
                    };
                    return [self.thir.stmts.push(stmt_)];
                }
                case "Item": return [];
                case "Let": {
                    let local = stmt.kind.local;
                    let remainder_scope = region.Scope({
                        local_id: block_id,
                        data: region.ScopeData.Remainder(region.FirstStatementIndex.new(index)),
                    });
                    let else_block = local.els && self.mirror_block(local.els);
                    let pattern = self.pattern_from_hir_with_annotation(local.pat, local.ty);
                    let span = local.span;
                    if (local.init) {
                        let init_span = local.init.span;
                        if (Span.contains(local.span, init_span) && Span.ctxt(local.span) === Span.ctxt(init_span)) {
                            span = Span.with_hi(local.span, init_span.hi);
                        }
                    }
                    let initializer = local.init && self.mirror_expr(local.init);
                    let stmt_ = {
                        kind: StmtKind.Let({
                            remainder_scope,
                            init_scope: region.Scope({ local_id: hir_id.local_id, data: region.ScopeData.Node }),
                            pattern, initializer, else_block, hir_id: local.hir_id, span,
                        }),
                    };
                    return [self.thir.stmts.push(stmt_)];
                }
                default: throw SyntaxError();
            }
        });
    }
}
