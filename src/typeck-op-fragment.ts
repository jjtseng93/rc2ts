import {groups,item,matchArms,top} from "./fragment";
import {macroUses} from "./mbe-fragment";
import {methods,projection,select,upstream,writeFragments} from "./projection";
import {numericEnum} from "./unit-enum";

export async function typeckOpFragment(input?:string){
  const file="rustc_hir_typeck/src/op",t=await upstream(file,input),impl=item(t,"impl","FnCtxt");
  const source=macroUses(t,["AssignOp","BinOp","AssignOpKind","BinOpKind","Expr","Ty","Span","FnCtxt","Expectation"]);
  source.push(impl.head.join(" ")+" {");
  const out=['import { Base, hir, Ty, Span, Expr, Expectation, None, E0067, cases, bool } from "../../../src/typeck";',"",
    "export abstract class FnCtxt extends Base {"];
  const method=methods(impl.body,source,out);
  method("check_expr_assign_op","(expr: Expr<unknown>, op: hir.AssignOp, lhs: Expr<unknown>, rhs: Expr<unknown>, expected: Expectation): Ty",[
    "let(lhs_ty,rhs_ty,_return_ty)=self.check_overloaded_binop(expr,lhs,rhs,Op::AssignOp(op),expected);let category=BinOpCategory::from(op.node);",
    "if !lhs_ty.is_ty_var()&&!rhs_ty.is_ty_var()&&is_builtin_binop(lhs_ty,rhs_ty,category){self.enforce_builtin_binop_types(lhs.span,lhs_ty,rhs.span,rhs_ty,category);}",
    "self.check_lhs_assignable(lhs,E0067,op.span,",");self.tcx.types.unit"],`
let [lhs_ty, rhs_ty, _return_ty] = self.check_overloaded_binop(expr, lhs, rhs, hir.from_assign(op.node), expected);
let category = from_assign_op(op.node);
if (!lhs_ty.is_ty_var() && !rhs_ty.is_ty_var() && is_builtin_binop(lhs_ty, rhs_ty, category)) {
    self.enforce_builtin_binop_types(lhs.span, lhs_ty, rhs.span, rhs_ty, category);
}
self.check_lhs_assignable(lhs, E0067, op.span);
return self.tcx.types.unit;`);
  method("check_expr_binop","(expr: Expr<unknown>, op: hir.BinOp, lhs_expr: Expr<unknown>, rhs_expr: Expr<unknown>, expected: Expectation): Ty",[
    "let tcx=self.tcx;", "match BinOpCategory::from(op.node){BinOpCategory::Shortcircuit=>{self.check_expr_coercible_to_type(lhs_expr,tcx.types.bool,None);",
    "self.check_expr_coercible_to_type(rhs_expr,tcx.types.bool,None);","tcx.types.bool}_=>{let(lhs_ty,rhs_ty,return_ty)=self.check_overloaded_binop(expr,lhs_expr,rhs_expr,Op::BinOp(op),expected);",
    "let category=BinOpCategory::from(op.node);if !lhs_ty.is_ty_var()&&!rhs_ty.is_ty_var()&&is_builtin_binop(lhs_ty,rhs_ty,category){let builtin_return_ty=self.enforce_builtin_binop_types(lhs_expr.span,lhs_ty,rhs_expr.span,rhs_ty,category,);self.demand_eqtype(expr.span,builtin_return_ty,return_ty);builtin_return_ty}else{return_ty}}}"],`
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
}`);
  method("enforce_builtin_binop_types","(lhs_span: Span, lhs_ty: Ty, rhs_span: Span, rhs_ty: Ty, category: BinOpCategory): Ty",[
    "let tcx=self.tcx;match category{BinOpCategory::Shortcircuit=>{self.demand_suptype(lhs_span,tcx.types.bool,lhs_ty);self.demand_suptype(rhs_span,tcx.types.bool,rhs_ty);tcx.types.bool}",
    "BinOpCategory::Shift=>lhs_ty,BinOpCategory::Math|BinOpCategory::Bitwise=>{self.demand_suptype(rhs_span,lhs_ty,rhs_ty);lhs_ty}",
    "BinOpCategory::Comparison=>{self.demand_suptype(rhs_span,lhs_ty,rhs_ty);tcx.types.bool}}"],`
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
}`);
  method("check_overloaded_binop","(expr: Expr<unknown>, lhs_expr: Expr<unknown>, rhs_expr: Expr<unknown>, op: hir.BinOpKind, expected: Expectation): [Ty, Ty, Ty]",[
    "let lhs_ty=self.check_expr(lhs_expr);","let rhs_ty_var=self.next_ty_var(rhs_expr.span);",
    "let rhs_ty=self.check_expr_coercible_to_type_or_error(rhs_expr,rhs_ty_var,Some(lhs_expr),",");let rhs_ty=self.deeply_resolve_ignoring_regions_with_obligations(rhs_ty);",
    "let return_ty=self.overloaded_binop_ret_ty(expr,lhs_expr,rhs_expr,op,expected,lhs_ty,result,rhs_ty,);(lhs_ty,rhs_ty,return_ty)"],`
let lhs_ty = self.check_expr(lhs_expr);
let rhs_ty_var = self.next_ty_var(rhs_expr.span);
let rhs_ty = self.check_expr_coercible_to_type(rhs_expr, rhs_ty_var, None);
let category = from_bin_op(op);
let result = is_builtin_binop(lhs_ty, rhs_ty, category);
if (!result || (category === BinOpCategory.Bitwise && lhs_ty.is_floating_point())) {
    return self.invalid_binop(expr.span, op, lhs_ty, rhs_ty);
}
let return_ty = category === BinOpCategory.Comparison ? self.tcx.types.bool : lhs_ty;
return [lhs_ty, rhs_ty, return_ty];`);
  source.push("}");
  out.push("}","");
  const def=item(t,"enum","BinOpCategory");
  source.push(def.tokens.join(" "));
  out.push(numericEnum("BinOpCategory",def.body,file).ts,"");
  for(const name of ["BinOpKind","AssignOpKind"]){
    const conv=groups(t,"impl","From").find(v=>v.head.includes(name) && v.head.at(-1)==="BinOpCategory")!;
    const fn=item(conv.body,"fn","from"),b=fn.body;
    select(b,"use hir::"+name+"::*;match op {");
    const method=name==="BinOpKind"?"from_bin_op":"from_assign_op";
    source.push(conv.tokens.join(" "));
    out.push("export const "+method+" = cases(hir."+name+", {");
    for(const {pattern,value} of matchArms(b.slice(top(b,"{")+1,-1))){
      if(!/^\w+(\|\w+)*$/.test(pattern.join("")) || value[0]!=="BinOpCategory" || value.length!==3)throw SyntaxError(name);
      out.push('    "' + pattern.join("") + '": BinOpCategory.' + value[2]+",");
    }
    out.push("});","");
  }
  const builtin=item(t,"fn","is_builtin_binop"),match=top(builtin.body,"match");
  source.push([...builtin.head,"{",...builtin.body.slice(match),"}"].join(" "));
  out.push("export function is_builtin_binop(lhs: Ty, rhs: Ty, category: BinOpCategory): bool {","    switch (category) {");
  for(const {pattern,value} of matchArms(builtin.body.slice(match+3,-1))){
    const expression=(value[0]==="{"?value.slice(1,-1):value).join("");
    if(pattern[0]!=="BinOpCategory" || !/^(true|(?:(?:lhs|rhs)\.\w+\(\)(?:\|\||&&)?)+)$/.test(expression))throw SyntaxError("changed builtin operator predicate");
    out.push("        case BinOpCategory."+pattern[2]+":","            return "+expression.replaceAll("||","\n                || ").replaceAll("&&"," && ")+";");
  }
  out.push("    }","}");
  return projection(file,source,out);
}
if(import.meta.main)await writeFragments([await typeckOpFragment()]);
