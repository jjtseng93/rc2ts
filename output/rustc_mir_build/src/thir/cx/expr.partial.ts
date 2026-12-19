import { Definition, hir, region, Ty, Res, Span, Expr, ExprId, ExprKind, Box } from "../../../../../src/thir-cx";

import { ThirBuildCx as Base } from "./block.partial";

export abstract class ThirBuildCx<tcx> extends Base<tcx> {
    mirror_expr(hir_expr: hir.Expr<tcx>): ExprId {
        let self = this;
        let expr_scope = region.Scope({ local_id: hir_expr.hir_id.local_id, data: region.ScopeData.Node });
        let expr = self.make_mirror_unadjusted(hir_expr);
        let ty = expr.ty;
        let value = self.thir.exprs.push(expr);
        expr = {
            temp_scope_id: expr_scope.local_id,
            ty,
            span: hir_expr.span,
            kind: ExprKind.Scope({ region_scope: expr_scope, value, hir_id: hir_expr.hir_id }),
        };
        return self.thir.exprs.push(expr);
    }

    make_mirror_unadjusted(expr: hir.Expr<tcx>): Expr<tcx> {
        let self = this;
        let expr_ty = self.typeck_results.expr_ty(expr);
        let mk_expr = (kind: ExprKind<tcx>, ty: Ty<tcx>) => ({
            temp_scope_id: expr.hir_id.local_id, span: expr.span, ty, kind,
        });
        let kind: ExprKind<tcx>;
        switch (expr.kind.tag) {
            case "Call": {
                let fun = expr.kind.callee;
                let fn_ty = self.typeck_results.node_type(fun.hir_id);
                let args = expr.kind.args.map(arg => self.mirror_expr(arg));
                kind = ExprKind.Call({ ty: fn_ty, fun: self.mirror_expr(fun), args,
                    from_hir_call: true, fn_span: expr.span });
                break;
            }
            case "Block":
                kind = ExprKind.Block({ block: self.mirror_block(expr.kind.block) });
                break;
            case "Lit":
                kind = ExprKind.Literal({ lit: expr.kind.literal, neg: false });
                break;
            case "Path": {
                let res = self.typeck_results.qpath_res(expr.kind.path, expr.hir_id);
                kind = self.convert_path_expr(expr, res);
                break;
            }
            default: throw SyntaxError();
        }
        return mk_expr(kind, expr_ty);
    }

    convert_path_expr(expr: hir.Expr<tcx>, res: Res): ExprKind<tcx> {
        let self = this;
        return self.convert_path(expr.hir_id, expr.hir_id.local_id, expr.span, res);
    }

    convert_path(hir_id: hir.HirId, temp_scope_id: hir.ItemLocalId, span: Span, res: Res): ExprKind<tcx> {
        let self = this;
        if (!(res instanceof Definition)) throw SyntaxError();
        if (res.kind === "Fn" || res.kind === "AssocFn") {
            let user_ty = self.user_args_applied_to_res(hir_id, res);
            return ExprKind.ZstLiteral({ user_ty });
        }
        throw SyntaxError();
    }
}
