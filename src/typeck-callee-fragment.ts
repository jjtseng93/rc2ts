import {item} from "./fragment";
import {macroUses} from "./mbe-fragment";
import {methods,projection,upstream,writeFragments} from "./projection";

export async function calleeFragment(input?:string){
  const file="rustc_hir_typeck/src/callee",t=await upstream(file,input),impl=item(t,"impl","FnCtxt");
  const source=macroUses(t,["FnCtxt","Ty","Expectation","FnSig"]);
  source.push(impl.head.join(" ")+" {");
  const out=['import { hir, Ty, Expectation, FnSig, Some, CallArgs, None, Option, CallStep } from "../../../src/typeck";',
    'import { FnCtxt as Base } from "./fn_ctxt/checks.partial";',"",
    "export abstract class FnCtxt<tcx = unknown> extends Base<tcx> {"];
  const method=methods(impl.body,source,out);
  method("check_expr_call","(call_expr: hir.Expr<tcx>, callee_expr: hir.Expr<tcx>, arg_exprs: readonly hir.Expr<tcx>[], expected: Expectation): Ty",[
    "let original_callee_ty=match &callee_expr.kind{hir::ExprKind::Path(hir::QPath::Resolved(..)|hir::QPath::TypeRelative(..))=>self.check_expr_with_expectation_and_args(callee_expr,Expectation::NoExpectation,Some((call_expr,arg_exprs)),),_=>self.check_expr(callee_expr),};",
    "let expr_ty=self.deeply_resolve_ignoring_regions_with_obligations(original_callee_ty);",
    "let mut result=None;","result=self.try_overloaded_call_step(call_expr,callee_expr,arg_exprs,&autoderef);",
    "let output=match result{None=>{for arg in arg_exprs{self.check_expr(arg);}","let guar=self.report_invalid_callee(call_expr,callee_expr,expr_ty,arg_exprs);","}","Some(CallStep::Builtin(callee_ty))=>{self.confirm_builtin_call(call_expr,callee_expr,callee_ty,arg_exprs,expected)}","};","output"],`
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
return output;`);
  method("try_overloaded_call_step","(call_expr: hir.Expr<tcx>, callee_expr: hir.Expr<tcx>, arg_exprs: readonly hir.Expr<tcx>[], autoderef: Ty): Option<CallStep>",[
    "let adjusted_ty=self.deeply_resolve_ignoring_regions_with_obligations(autoderef.final_ty());",
    "match adjusted_ty.kind(){ty::FnDef(..)", "=>{","return Some(CallStep::Builtin(adjusted_ty));}","ty::Infer(ty::TyVar(vid))=>{","self.type_must_be_known_at_this_point(autoderef.span(),adjusted_ty);return None;","}","_=>{}","}"],`
let adjusted_ty = self.deeply_resolve_ignoring_regions_with_obligations(autoderef);
if (self.tcx.is_fn_def(adjusted_ty)) {
    return Some(CallStep.Builtin(adjusted_ty));
}
if (adjusted_ty.is_ty_var()) {
    self.type_must_be_known_at_this_point(callee_expr.span, adjusted_ty);
}
return None;`);
  method("confirm_builtin_call","(call_expr: hir.Expr<tcx>, callee_expr: hir.Expr<tcx>, callee_ty: Ty, arg_exprs: readonly hir.Expr<tcx>[], expected: Expectation): Ty",[
    "match callee_ty.kind(){ty::FnDef(def_id,args)=>{",
    "let fn_sig=self.tcx.fn_sig(def_id)",";",
    "self.check_argument_types_maybe_method_like(&fn_sig,call_expr,arg_exprs,expected,",");","fn_sig.output()"],`
let def_id = callee_ty.name();
let fn_sig = self.tcx.fn_sig(def_id, callee_expr.span);
self.check_argument_types_maybe_method_like(fn_sig, call_expr, arg_exprs, expected);
return fn_sig.output();`);
  method("check_argument_types_maybe_method_like","(fn_sig: FnSig, call_expr: hir.Expr<tcx>, arg_exprs: readonly hir.Expr<tcx>[], expected: Expectation)",[
    "let mut formal_inputs=Cow::Borrowed(fn_sig.inputs());",
    "let do_check=||{self.check_argument_types(call_expr.span,call_expr,&formal_inputs,fn_sig.output(),expected,arg_exprs,",");};","return do_check();"],`
let formal_inputs = fn_sig.inputs();
let do_check = () => {
    self.check_argument_types(
        call_expr.span, call_expr, formal_inputs, fn_sig.output(), expected, arg_exprs,
    );
};
return do_check();`);
  source.push("}");out.push("}");
  return projection(file,source,out);
}
if(import.meta.main)await writeFragments([await calleeFragment()]);
