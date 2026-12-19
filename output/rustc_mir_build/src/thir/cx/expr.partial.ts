import { Definition, Binding, hir, region, Ty, Res, Span, Expr, ExprId, ExprKind, Box, BinOp, AssignOp, UnOp, LogicalOp, LocalVarId, arms } from "../../../../../src/thir-cx";

import { ThirBuildCx as Base } from "./block.partial";

export abstract class ThirBuildCx<tcx> extends Base<tcx> {
    mirror_exprs(exprs: readonly hir.Expr<tcx>[]): Box<[ExprId]> {
        let self = this;
        return exprs.map(expr => self.mirror_expr(expr));
    }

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
                if (self.typeck_results.isFlow(fn_ty)) {
                    kind = self.typeck_results.control(expr.hir_id, fn_ty, args);
                    break;
                }
                kind = ExprKind.Call({ ty: fn_ty, fun: self.mirror_expr(fun), args,
                    from_hir_call: true, fn_span: expr.span });
                break;
            }
            case "Block":
                kind = ExprKind.Block({ block: self.mirror_block(expr.kind.block) });
                break;
            case "Assign": {
                let {lhs, rhs} = expr.kind;
                kind = ExprKind.Assign({ lhs: self.mirror_expr(lhs), rhs: self.mirror_expr(rhs) });
                break;
            }
            case "AssignOp": {
                let {op, lhs, rhs} = expr.kind;
                kind = ExprKind.AssignOp({
                    op: assign_op(op.node), lhs: self.mirror_expr(lhs), rhs: self.mirror_expr(rhs),
                });
                break;
            }
            case "Lit":
                kind = ExprKind.Literal({ lit: expr.kind.literal, neg: false });
                break;
            case "Binary": {
                let {op, lhs, rhs} = expr.kind;
                switch (op.node) {
                    case hir.BinOpKind.And:
                        kind = ExprKind.LogicalOp({
                            op: LogicalOp.And, lhs: self.mirror_expr(lhs), rhs: self.mirror_expr(rhs),
                        });
                        break;
                    case hir.BinOpKind.Or:
                        kind = ExprKind.LogicalOp({
                            op: LogicalOp.Or, lhs: self.mirror_expr(lhs), rhs: self.mirror_expr(rhs),
                        });
                        break;
                    default:
                        kind = ExprKind.Binary({
                            op: bin_op(op.node), lhs: self.mirror_expr(lhs), rhs: self.mirror_expr(rhs),
                        });
                }
                break;
            }
            case "Unary": {
                let arg = expr.kind.operand;
                switch (expr.kind.unop) {
                    case hir.UnOp.Not:
                        kind = ExprKind.Unary({ op: UnOp.Not, arg: self.mirror_expr(arg) });
                        break;
                    case hir.UnOp.Neg:
                        if (arg.kind.tag === "Lit") {
                            kind = ExprKind.Literal({ lit: arg.kind.literal, neg: true });
                        } else {
                            kind = ExprKind.Unary({ op: UnOp.Neg, arg: self.mirror_expr(arg) });
                        }
                        break;
                    default: throw SyntaxError("unsupported unary operation");
                }
                break;
            }
            case "Path": {
                let res = self.typeck_results.qpath_res(expr.kind.path, expr.hir_id);
                kind = self.convert_path_expr(expr, res);
                break;
            }
            case "Tup":
                kind = ExprKind.Tuple({ fields: self.mirror_exprs(expr.kind.tuple) });
                break;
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
        if (res instanceof Binding) return self.convert_var(res.id);
        if (!(res instanceof Definition)) throw SyntaxError();
        if (res.kind === "Fn" || res.kind === "AssocFn") {
            let user_ty = self.user_args_applied_to_res(hir_id, res);
            return ExprKind.ZstLiteral({ user_ty });
        }
        throw SyntaxError();
    }

    convert_var(var_hir_id: hir.HirId): ExprKind<tcx> {
        return ExprKind.VarRef({ id: LocalVarId(var_hir_id) });
    }
}

export const bin_op = arms<hir.BinOpKind, BinOp>([
    [[hir.BinOpKind.Add], BinOp.Add],
    [[hir.BinOpKind.Sub], BinOp.Sub],
    [[hir.BinOpKind.Mul], BinOp.Mul],
    [[hir.BinOpKind.Div], BinOp.Div],
    [[hir.BinOpKind.Rem], BinOp.Rem],
    [[hir.BinOpKind.BitXor], BinOp.BitXor],
    [[hir.BinOpKind.BitAnd], BinOp.BitAnd],
    [[hir.BinOpKind.BitOr], BinOp.BitOr],
    [[hir.BinOpKind.Shl], BinOp.Shl],
    [[hir.BinOpKind.Shr], BinOp.Shr],
    [[hir.BinOpKind.Eq], BinOp.Eq],
    [[hir.BinOpKind.Lt], BinOp.Lt],
    [[hir.BinOpKind.Le], BinOp.Le],
    [[hir.BinOpKind.Ne], BinOp.Ne],
    [[hir.BinOpKind.Ge], BinOp.Ge],
    [[hir.BinOpKind.Gt], BinOp.Gt],
]);

export const assign_op = arms<hir.AssignOpKind, AssignOp>([
    [[hir.AssignOpKind.AddAssign], AssignOp.AddAssign],
    [[hir.AssignOpKind.SubAssign], AssignOp.SubAssign],
    [[hir.AssignOpKind.MulAssign], AssignOp.MulAssign],
    [[hir.AssignOpKind.DivAssign], AssignOp.DivAssign],
    [[hir.AssignOpKind.RemAssign], AssignOp.RemAssign],
    [[hir.AssignOpKind.BitXorAssign], AssignOp.BitXorAssign],
    [[hir.AssignOpKind.BitAndAssign], AssignOp.BitAndAssign],
    [[hir.AssignOpKind.BitOrAssign], AssignOp.BitOrAssign],
    [[hir.AssignOpKind.ShlAssign], AssignOp.ShlAssign],
    [[hir.AssignOpKind.ShrAssign], AssignOp.ShrAssign],
]);
