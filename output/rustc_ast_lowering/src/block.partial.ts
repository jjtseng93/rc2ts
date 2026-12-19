import { hir, $hir, Block, BlockCheckMode, Local, ImplTraitContext, ImplTraitPosition, Expr, Stmt, Some, None, Option, bool } from "../../../src/lowering";
import { LoweringContext as Base } from "./pat.partial";

export abstract class LoweringContext<hir> extends Base<hir> {
    abstract lower_expr(e: Expr): hir.Expr<hir>;

    lower_block(b: Block, targeted_by_break: bool): $hir<hir.Block<hir>> {
        let self = this;
        let hir_id = self.lower_node_id(b.id);
        return self.arena.alloc(self.lower_block_noalloc(hir_id, b, targeted_by_break));
    }

    lower_block_noalloc(hir_id: hir.HirId, b: Block, targeted_by_break: bool): hir.Block<hir> {
        let self = this;
        let {stmts, expr} = self.lower_stmts(b.stmts);
        let rules = self.lower_block_check_mode(b.rules);
        return { hir_id, stmts, expr, rules, span: self.lower_span(b.span), targeted_by_break };
    }

    lower_stmts(ast_stmts: Stmt[]): {stmts: $hir<[hir.Stmt<hir>]>, expr: Option<hir.Expr<hir>>} {
        let self = this;
        let stmts: hir.Stmt<hir>[] = [];
        let expr: Option<hir.Expr<hir>> = None;
        for (let i = 0; i < ast_stmts.length; i++) {
            let s = ast_stmts[i];
            if (!(s instanceof Stmt)) throw Error();
            switch (s.kind.tag) {
                case "Let": {
                    let hir_id = self.lower_node_id(s.id);
                    let local = self.lower_local(s.kind.local, s);
                    self.alias_attrs(hir_id, local.hir_id);
                    let kind = hir.StmtKind.Let(local);
                    let span = self.lower_span(s.span);
                    stmts.push(new hir.Stmt(hir_id, kind, span));
                    break;
                }
                case "Expr": {
                    let e = self.lower_expr(s.kind.expr);
                    if (i + 1 === ast_stmts.length) {
                        expr = Some(e);
                    } else {
                        let hir_id = self.lower_node_id(s.id);
                        self.alias_attrs(hir_id, e.hir_id);
                        let kind = hir.StmtKind.Expr(e);
                        let span = self.lower_span(s.span);
                        stmts.push(new hir.Stmt(hir_id, kind, span));
                    }
                    break;
                }
                case "Semi": {
                    let e = self.lower_expr(s.kind.expr);
                    let hir_id = self.lower_node_id(s.id);
                    self.alias_attrs(hir_id, e.hir_id);
                    let kind = hir.StmtKind.Semi(e);
                    let span = self.lower_span(s.span);
                    stmts.push(new hir.Stmt(hir_id, kind, span));
                    break;
                }
                case "Empty": break;
                default: throw SyntaxError();
            }
        }
        return {stmts:self.arena.alloc_from_iter_stmts(stmts), expr};
    }

    lower_local(l: Local, s: Stmt): $hir<hir.LetStmt<hir>> {
        let self = this;
        let super_ = l.super_ && self.lower_span(l.super_);
        let ty = l.ty && self.lower_ty_alloc(l.ty, ImplTraitContext.Disallowed(ImplTraitPosition.Variable));
        let init = l.kind.tag === "Init" ? self.lower_expr(l.kind.init) : None;
        let hir_id = self.lower_node_id(l.id);
        let pat = self.lower_pat(l.pat);
        let els = None;
        let span = self.lower_span(l.span);
        let source = hir.LocalSource.Normal;
        if (l.attrs.length) throw SyntaxError("unsupported local attribute");
        return self.arena.alloc({ hir_id, super_, ty, pat, init, els, span, source });
    }

    lower_block_check_mode(b: BlockCheckMode): hir.BlockCheckMode {
        let self = this;
        if (b.tag === "Default") return hir.BlockCheckMode.DefaultBlock;
        return hir.BlockCheckMode.UnsafeBlock(self.lower_unsafe_source(b.data));
    }
}
