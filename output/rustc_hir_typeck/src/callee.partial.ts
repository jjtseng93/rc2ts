import { hir, Ty, Expectation, FnSig, Some, CallArgs, None, Option, CallStep } from "../../../src/typeck";
import { FnCtxt as Base } from "./fn_ctxt/checks.partial";

export abstract class FnCtxt<tcx = unknown> extends Base<tcx> {
    check_expr_call(call_expr: hir.Expr<tcx>, callee_expr: hir.Expr<tcx>, arg_exprs: readonly hir.Expr<tcx>[], expected: Expectation): Ty {
        let self = this;
        let original_callee_ty = callee_expr.kind.tag === hir.ExprKind.Path
            ? self.check_expr_with_expectation_and_args(
                callee_expr, Expectation.NoExpectation, Some(new CallArgs(call_expr, arg_exprs)),
            )
            : self.check_expr(callee_expr);
        let expr_ty = self.deeply_resolve_ignoring_regions_with_obligations(original_callee_ty);
        let result = self.try_overloaded_call_step(call_expr, callee_expr, arg_exprs, expr_ty);
        if (result === None) {
            for (let arg of arg_exprs) {
                self.check_expr(arg);
            }
            return self.report_invalid_callee(call_expr, callee_expr, expr_ty, arg_exprs);
        }
        let callee_ty = result.callee_ty;
        let output = self.confirm_builtin_call(call_expr, callee_expr, callee_ty, arg_exprs, expected);
        return output;
    }

    try_overloaded_call_step(call_expr: hir.Expr<tcx>, callee_expr: hir.Expr<tcx>, arg_exprs: readonly hir.Expr<tcx>[], autoderef: Ty): Option<CallStep> {
        let self = this;
        let adjusted_ty = self.deeply_resolve_ignoring_regions_with_obligations(autoderef);
        if (self.tcx.is_fn_def(adjusted_ty)) {
            return Some(CallStep.Builtin(adjusted_ty));
        }
        if (adjusted_ty.is_ty_var()) {
            self.type_must_be_known_at_this_point(callee_expr.span, adjusted_ty);
        }
        return None;
    }

    confirm_builtin_call(call_expr: hir.Expr<tcx>, callee_expr: hir.Expr<tcx>, callee_ty: Ty, arg_exprs: readonly hir.Expr<tcx>[], expected: Expectation): Ty {
        let self = this;
        let def_id = callee_ty.name();
        let fn_sig = self.tcx.fn_sig(def_id, callee_expr.span);
        self.check_argument_types_maybe_method_like(fn_sig, call_expr, arg_exprs, expected);
        return fn_sig.output();
    }

    check_argument_types_maybe_method_like(fn_sig: FnSig, call_expr: hir.Expr<tcx>, arg_exprs: readonly hir.Expr<tcx>[], expected: Expectation) {
        let self = this;
        let formal_inputs = fn_sig.inputs();
        let do_check = () => {
            self.check_argument_types(
                call_expr.span, call_expr, formal_inputs, fn_sig.output(), expected, arg_exprs,
            );
        };
        return do_check();
    }

}
