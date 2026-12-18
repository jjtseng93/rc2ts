import { hir, region, BlockId, BlockSafety, Box, StmtId, StmtKind, Base, invalid } from "../../../../../src/thir-cx";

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
                default: throw SyntaxError();
            }
        });
    }
}
