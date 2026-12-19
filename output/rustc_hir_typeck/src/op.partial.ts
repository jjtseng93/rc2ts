import { Base, hir, Ty, Span, Expr, Expectation, None, E0067, cases, bool } from "../../../src/typeck";

export abstract class FnCtxt extends Base {
    check_expr_assign_op(expr: Expr<unknown>, op: hir.AssignOp, lhs: Expr<unknown>, rhs: Expr<unknown>, expected: Expectation): Ty {
        let self = this;
        let [lhs_ty, rhs_ty, _return_ty] = self.check_overloaded_binop(expr, lhs, rhs, hir.from_assign(op.node), expected);
        let category = from_assign_op(op.node);
        if (!lhs_ty.is_ty_var() && !rhs_ty.is_ty_var() && is_builtin_binop(lhs_ty, rhs_ty, category)) {
            self.enforce_builtin_binop_types(lhs.span, lhs_ty, rhs.span, rhs_ty, category);
        }
        self.check_lhs_assignable(lhs, E0067, op.span);
        return self.tcx.types.unit;
    }

    check_expr_binop(expr: Expr<unknown>, op: hir.BinOp, lhs_expr: Expr<unknown>, rhs_expr: Expr<unknown>, expected: Expectation): Ty {
        let self = this;
        let tcx = self.tcx;
        if (from_bin_op(op.node) === BinOpCategory.Shortcircuit) {
            self.check_expr_coercible_to_type(lhs_expr, tcx.types.bool, None);
            self.check_expr_coercible_to_type(rhs_expr, tcx.types.bool, None);
            return tcx.types.bool;
        } else {
            let [lhs_ty, rhs_ty, return_ty] = self.check_overloaded_binop(expr, lhs_expr, rhs_expr, op.node, expected);
            let category = from_bin_op(op.node);
            if (!lhs_ty.is_ty_var() && !rhs_ty.is_ty_var() && is_builtin_binop(lhs_ty, rhs_ty, category)) {
                let builtin_return_ty = self.enforce_builtin_binop_types(
                    lhs_expr.span, lhs_ty, rhs_expr.span, rhs_ty, category,
                );
                self.demand_eqtype(expr.span, builtin_return_ty, return_ty);
                return builtin_return_ty;
            } else {
                return return_ty;
            }
        }
    }

    enforce_builtin_binop_types(lhs_span: Span, lhs_ty: Ty, rhs_span: Span, rhs_ty: Ty, category: BinOpCategory): Ty {
        let self = this;
        let tcx = self.tcx;
        switch (category) {
            case BinOpCategory.Shortcircuit:
                self.demand_suptype(lhs_span, tcx.types.bool, lhs_ty);
                self.demand_suptype(rhs_span, tcx.types.bool, rhs_ty);
                return tcx.types.bool;
            case BinOpCategory.Shift: return lhs_ty;
            case BinOpCategory.Math:
            case BinOpCategory.Bitwise:
                self.demand_suptype(rhs_span, lhs_ty, rhs_ty);
                return lhs_ty;
            case BinOpCategory.Comparison:
                self.demand_suptype(rhs_span, lhs_ty, rhs_ty);
                return tcx.types.bool;
        }
    }

    check_overloaded_binop(expr: Expr<unknown>, lhs_expr: Expr<unknown>, rhs_expr: Expr<unknown>, op: hir.BinOpKind, expected: Expectation): [Ty, Ty, Ty] {
        let self = this;
        let lhs_ty = self.check_expr(lhs_expr);
        let rhs_ty_var = self.next_ty_var(rhs_expr.span);
        let rhs_ty = self.check_expr_coercible_to_type(rhs_expr, rhs_ty_var, None);
        let category = from_bin_op(op);
        let result = is_builtin_binop(lhs_ty, rhs_ty, category);
        if (!result || (category === BinOpCategory.Bitwise && lhs_ty.is_floating_point())) {
            return self.invalid_binop(expr.span, op, lhs_ty, rhs_ty);
        }
        let return_ty = category === BinOpCategory.Comparison ? self.tcx.types.bool : lhs_ty;
        return [lhs_ty, rhs_ty, return_ty];
    }

}

export enum BinOpCategory {
    Shortcircuit,
    Shift,
    Math,
    Bitwise,
    Comparison,
}


export const from_bin_op = cases(hir.BinOpKind, {
    "Shl|Shr": BinOpCategory.Shift,
    "Add|Sub|Mul|Div|Rem": BinOpCategory.Math,
    "BitXor|BitAnd|BitOr": BinOpCategory.Bitwise,
    "Eq|Ne|Lt|Le|Ge|Gt": BinOpCategory.Comparison,
    "And|Or": BinOpCategory.Shortcircuit,
});

export const from_assign_op = cases(hir.AssignOpKind, {
    "ShlAssign|ShrAssign": BinOpCategory.Shift,
    "AddAssign|SubAssign|MulAssign|DivAssign|RemAssign": BinOpCategory.Math,
    "BitXorAssign|BitAndAssign|BitOrAssign": BinOpCategory.Bitwise,
});

export function is_builtin_binop(lhs: Ty, rhs: Ty, category: BinOpCategory): bool {
    switch (category) {
        case BinOpCategory.Shortcircuit:
            return true;
        case BinOpCategory.Shift:
            return lhs.references_error()
                || rhs.references_error()
                || lhs.is_integral() && rhs.is_integral();
        case BinOpCategory.Math:
            return lhs.references_error()
                || rhs.references_error()
                || lhs.is_integral() && rhs.is_integral()
                || lhs.is_floating_point() && rhs.is_floating_point();
        case BinOpCategory.Bitwise:
            return lhs.references_error()
                || rhs.references_error()
                || lhs.is_integral() && rhs.is_integral()
                || lhs.is_floating_point() && rhs.is_floating_point()
                || lhs.is_bool() && rhs.is_bool();
        case BinOpCategory.Comparison:
            return lhs.references_error()
                || rhs.references_error()
                || lhs.is_scalar() && rhs.is_scalar();
    }
}
