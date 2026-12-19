import { hir, Ty, Expectation, ExprKind, ExpectHasType, NoExpectation, Option, None, Some, CallArgs, Span, Needs, AllowTwoPhase, E0070 } from "../../../src/typeck";
import { FnCtxt as Base } from "./callee.partial";

export class FnCtxt<tcx = unknown> extends Base<tcx> {
    check_expr_has_type_or_error(expr: hir.Expr<tcx>, expected_ty: Ty): Ty {
        let self = this;
        let ty = self.check_expr_with_expectation(expr, ExpectHasType(expected_ty));
        self.demand_suptype(expr.span, expected_ty, ty);
        return ty;
    }

    check_expr_coercible_to_type(expr: hir.Expr<tcx>, expected: Ty, expected_ty_expr: Option<hir.Expr<tcx>>): Ty {
        let self = this;
        return self.check_expr_coercible_to_type_or_error(expr, expected, expected_ty_expr);
    }

    check_expr_coercible_to_type_or_error(expr: hir.Expr<tcx>, expected: Ty, expected_ty_expr: Option<hir.Expr<tcx>>): Ty {
        let self = this;
        let ty = self.check_expr_with_hint(expr, expected);
        self.demand_coerce_diag(expr, ty, expected, expected_ty_expr, AllowTwoPhase.No);
        return ty;
    }

    check_expr_with_hint(expr: hir.Expr<tcx>, expected: Ty): Ty {
        let self = this;
        return self.check_expr_with_expectation(expr, ExpectHasType(expected));
    }

    check_expr(expr: hir.Expr<tcx>): Ty {
        let self = this;
        return self.check_expr_with_expectation(expr, NoExpectation);
    }

    check_expr_with_expectation(expr: hir.Expr<tcx>, expected: Expectation): Ty {
        let self = this;
        return self.check_expr_with_expectation_and_args(expr, expected, None);
    }

    check_expr_with_expectation_and_args(expr: hir.Expr<tcx>, expected: Expectation, call_expr_and_args: Option<CallArgs>): Ty {
        let self = this;
        let ty = expr.kind.tag === hir.ExprKind.Path
            ? self.check_expr_path(expr.kind.path, expr, call_expr_and_args)
            : self.check_expr_kind(expr, expected);
        ty = self.deeply_resolve_ignoring_regions(ty);
        self.write_ty(expr.hir_id, ty);
        return ty;
    }

    check_expr_kind(expr: hir.Expr<tcx>, expected: Expectation): Ty {
        let self = this;
        let k = expr.kind;
        switch (k.tag) {
            case ExprKind.Lit: return self.check_expr_lit(k.literal, expr.hir_id, expected);
            case ExprKind.Binary: return self.check_expr_binop(expr, k.op, k.lhs, k.rhs, expected);
            case ExprKind.Assign: return self.check_expr_assign(expr, expected, k.lhs, k.rhs, k.span);
            case ExprKind.AssignOp: return self.check_expr_assign_op(expr, k.op, k.lhs, k.rhs, expected);
            case ExprKind.Unary: return self.check_expr_unop(k.unop, k.operand, expected, expr);
            case ExprKind.Path: return self.check_expr_path(k.path, expr, None);
            case ExprKind.Block: return self.check_expr_block(k.block, expected);
            case ExprKind.Call: return self.check_expr_call(expr, k.callee, k.args, expected);
            case ExprKind.Tup: return self.check_expr_tuple(k.tuple, expected, expr);
            default: throw SyntaxError("unsupported HIR expression " + k.tag);
        }
    }

    check_expr_unop(unop: hir.UnOp, oprnd: hir.Expr<tcx>, expected: Expectation, expr: hir.Expr<tcx>): Ty {
        let self = this;
        let expected_inner = unop === hir.UnOp.Deref ? NoExpectation : expected;
        let oprnd_t = self.check_expr_with_expectation(oprnd, expected_inner);
        switch (unop) {
            case hir.UnOp.Not: {
                oprnd_t = self.deeply_resolve_ignoring_regions_with_obligations(oprnd_t);
                let result = self.check_user_unop(expr, oprnd_t, unop, expected_inner);
                return oprnd_t.is_integral() || oprnd_t.is_bool() ? oprnd_t : result;
            }
            case hir.UnOp.Neg: {
                oprnd_t = self.deeply_resolve_ignoring_regions_with_obligations(oprnd_t);
                let result = self.check_user_unop(expr, oprnd_t, unop, expected_inner);
                return oprnd_t.is_numeric() ? oprnd_t : result;
            }
            default: throw SyntaxError("unsupported dereference");
        }
    }

    check_expr_path(qpath: hir.QPath<tcx>, expr: hir.Expr<tcx>, call_expr_and_args: Option<CallArgs>): Ty {
        let self = this;
        let ty = self.check_qpath(qpath, expr.hir_id, expr.span, Some(expr), call_expr_and_args);
        return ty;
    }

    check_expr_assign(expr: hir.Expr<tcx>, expected: Expectation, lhs: hir.Expr<tcx>, rhs: hir.Expr<tcx>, span: Span): Ty {
        let self = this;
        let expected_ty = expected.only_has_type(self);
        if (expected_ty?.is_bool()) {
            return self.expr_assign_expected_bool_error(expr, lhs, rhs, span);
        }
        let lhs_ty = self.check_expr_with_needs(lhs, Needs.MutPlace);
        let rhs_ty = self.check_expr_with_hint(rhs, lhs_ty);
        self.demand_coerce_diag(rhs, rhs_ty, lhs_ty, Some(lhs), AllowTwoPhase.No);
        self.check_lhs_assignable(lhs, E0070, span);
        return self.tcx.types.unit;
    }

    check_expr_tuple(elements: readonly hir.Expr<tcx>[], expected: Expectation, expr: hir.Expr<tcx>): Ty {
        let self = this;
        let fields: Ty[] = [];
        for (let e of elements) {
            let ty = self.next_ty_var(e.span);
            self.check_expr_coercible_to_type(e, ty, None);
            fields.push(ty);
        }
        let tuple = Ty.new_tup_from_iter(self.tcx, fields);
        return tuple;
    }

}
