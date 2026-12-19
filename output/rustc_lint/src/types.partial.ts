import { ast, hir, HirId, Span, tcx, PartialOrd, i128, u128, bool, Scalar, Option, Some, None, match, matches, UnusedComparisons, UNUSED_COMPARISONS, LateContext } from "../../../src/lint";
import { int_ty_range, lint_literal, uint_ty_range } from "./types/literal.partial";

export interface TypeLimits { last_visited_negation: Option<NegationInfo> }
interface NegationInfo {
    negation_span: Span,
    negated_id: hir.HirId,
}

export const TypeLimits = {
    new(): TypeLimits { return { last_visited_negation: None }; },

    check_lit<tcx>(self: TypeLimits, cx: LateContext<tcx>, hir_id: HirId, lit: hir.Lit, is_negated_pat: bool) {
        let negation_info;
        let surrounding_negation = is_negated_pat ? Some(lit.span)
            : (negation_info = self.last_visited_negation) && negation_info.negated_id === hir_id
                ? Some(negation_info.negation_span)
                : None;
        lint_literal(cx, hir_id, lit.span, lit, surrounding_negation);
    },

    check_expr<tcx>(self: TypeLimits, cx: LateContext<tcx>, e: hir.Expr<tcx>) {
        let k = e.kind;
        if (k.tag === hir.ExprKind.Unary && k.unop === hir.UnOp.Neg) {
            let expr = k.operand;
            self.last_visited_negation = Some<NegationInfo>({ negation_span: e.span, negated_id: expr.hir_id });
        } else if (k.tag === hir.ExprKind.Binary) {
            let {op: binop, lhs: l, rhs: r} = k;
            if (is_comparison(binop.node)) {
                if (!check_limits(cx, binop.node, l, r)) {
                    cx.warn_span_lint(UNUSED_COMPARISONS, e.span, UnusedComparisons);
                }
            }
        }
    },

}
function is_valid<T extends PartialOrd>(binop: hir.BinOpKind, v: T, min: T, max: T): bool {
    v = BigInt(v) as T;
    min = BigInt(min) as T;
    max = BigInt(max) as T;
    return match(binop, [
        hir.BinOpKind.Lt, v > min && v <= max,
        hir.BinOpKind.Le, v >= min && v < max,
        hir.BinOpKind.Gt, v >= min && v < max,
        hir.BinOpKind.Ge, v > min && v <= max,
        hir.BinOpKind.Eq, v >= min && v <= max,
        hir.BinOpKind.Ne, v >= min && v <= max,
    ]);
}

function rev_binop(binop: hir.BinOpKind): hir.BinOpKind {
    return match(binop, [
        hir.BinOpKind.Lt, hir.BinOpKind.Gt,
        hir.BinOpKind.Le, hir.BinOpKind.Ge,
        hir.BinOpKind.Gt, hir.BinOpKind.Lt,
        hir.BinOpKind.Ge, hir.BinOpKind.Le,
    ], binop);
}

function check_limits(cx: LateContext, binop: hir.BinOpKind, l: hir.Expr<tcx>, r: hir.Expr<tcx>): bool {
    let lit, expr, swap;
    if (l.kind.tag === hir.ExprKind.Lit) {
        lit = l; expr = r; swap = true;
    } else if (r.kind.tag === hir.ExprKind.Lit) {
        lit = r; expr = l; swap = false;
    } else return true;
    let norm_binop = swap ? rev_binop(binop) : binop;
    let kind = cx.typeck_results().node_type(expr.hir_id);
    if (kind.tag === "Int") {
        let int_ty = kind.value;
        let [min, max] = int_ty_range(int_ty);
        let lit_val: i128;
        let li = lit.kind.tag === hir.ExprKind.Lit ? lit.kind.literal : None;
        if (li && li.node instanceof Scalar && li.node.tag === ast.LitKind.Int) {
            let v = li.node.first;
            lit_val = v as i128;
        } else return true;
        return is_valid(norm_binop, lit_val, min, max);
    }
    if (kind.tag === "Uint") {
        let uint_ty = kind.value;
        let [min, max]: readonly [u128, u128] = uint_ty_range(uint_ty);
        let lit_val: u128;
        let li = lit.kind.tag === hir.ExprKind.Lit ? lit.kind.literal : None;
        if (li && li.node instanceof Scalar && li.node.tag === ast.LitKind.Int) {
            let v = li.node.first;
            lit_val = v;
        } else return true;
        return is_valid(norm_binop, lit_val, min, max);
    }
    return true;
}

function is_comparison(binop: hir.BinOpKind): bool {
    return matches(binop,
        hir.BinOpKind.Eq,
        hir.BinOpKind.Lt,
        hir.BinOpKind.Le,
        hir.BinOpKind.Ne,
        hir.BinOpKind.Ge,
        hir.BinOpKind.Gt,
    );
}
