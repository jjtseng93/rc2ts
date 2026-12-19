import {groups,item,matchArms,parts,top} from "./fragment";
import {macroUses} from "./mbe-fragment";
import {methods,projection,upstream,writeFragments} from "./projection";

// Translate the direct check_expr_* calls from the HIR match. A field is
// identified by its position in the Rust tuple variant, not by its binding.
function expressionArms(body:string[]){
  const fields:Record<string,string[]>={
    Lit:["literal"],Binary:["op","lhs","rhs"],Assign:["lhs","rhs","span"],AssignOp:["op","lhs","rhs"],
    Unary:["unop","operand"],Path:["path"],Block:["block","label"],Call:["callee","args"],Tup:["tuple"]
  };
  const ranges:string[]=[],code:string[]=[];
  const at=top(body,"{",top(body,"match"));
  for(const {pattern,value,tokens} of matchArms(body.slice(at+1,-1))){
    const tag=pattern[2],slots=fields[tag];
    if(!slots || pattern[0]!=="ExprKind")continue;
    const params=parts(pattern.slice(4,-1));
    const args:Record<string,string>={expr:"expr",expected:"expected",None:"None","expr.hir_id":"expr.hir_id"};
    for(let i=0;i<params.length;i++)args[params[i].at(-1)!]="k."+slots[i];
    const call=value[0]==="{"?value.slice(1,-1):value;
    if(params.length!==slots.length || !/^self\.check_expr_\w+\(.*\)$/.test(call.join("")))throw SyntaxError("unsupported HIR check "+tag);
    const actual=parts(call.slice(4,-1)).map(arg=>{
      const name=args[arg.join("")];
      if(!name || name.endsWith(".undefined"))throw SyntaxError("unknown argument "+arg);
      return name;
    });
    ranges.push(tokens.join(" "));
    code.push("    case ExprKind."+tag+": return self."+call[2]+"("+actual.join(", ")+");");
    delete fields[tag];
  }
  if(Object.keys(fields).length)throw SyntaxError("missing HIR check "+Object.keys(fields));
  return {ranges,code:code.join("\n")};
}

export async function typeckExprFragment(input?:string){
  const file="rustc_hir_typeck/src/expr",t=await upstream(file,input),impl=groups(t,"impl","FnCtxt")[0];
  const source=macroUses(t,["hir","Ty","ExpectHasType","NoExpectation","FnCtxt","ExprKind","Needs","Span","AllowTwoPhase"]);
  source.push(impl.head.join(" ")+" {");
  const out=['import { hir, Ty, Expectation, ExprKind, ExpectHasType, NoExpectation, Option, None, Some, CallArgs, Span, Needs, AllowTwoPhase, E0070 } from "../../../src/typeck";',
    'import { FnCtxt as Base } from "./callee.partial";',"",
    "export class FnCtxt<tcx = unknown> extends Base<tcx> {"];
  const method=methods(impl.body,source,out);
  method("check_expr_has_type_or_error","(expr: hir.Expr<tcx>, expected_ty: Ty): Ty",[
    "let mut ty=self.check_expr_with_expectation(expr,ExpectHasType(expected_ty));",
    "self.demand_suptype_diag(expr.span,expected_ty,ty)","ty"],`
let ty = self.check_expr_with_expectation(expr, ExpectHasType(expected_ty));
self.demand_suptype(expr.span, expected_ty, ty);
return ty;`);
  method("check_expr_coercible_to_type","(expr: hir.Expr<tcx>, expected: Ty, expected_ty_expr: Option<hir.Expr<tcx>>): Ty",[
    "self.check_expr_coercible_to_type_or_error(expr,expected,expected_ty_expr,|_,_|{})"],`
return self.check_expr_coercible_to_type_or_error(expr, expected, expected_ty_expr);`);
  method("check_expr_coercible_to_type_or_error","(expr: hir.Expr<tcx>, expected: Ty, expected_ty_expr: Option<hir.Expr<tcx>>): Ty",[
    "let ty=self.check_expr_with_hint(expr,expected);match self.demand_coerce_diag(expr,ty,expected,expected_ty_expr,AllowTwoPhase::No){Ok(ty)=>ty,","}"],`
let ty = self.check_expr_with_hint(expr, expected);
self.demand_coerce_diag(expr, ty, expected, expected_ty_expr, AllowTwoPhase.No);
return ty;`);
  method("check_expr_with_hint","(expr: hir.Expr<tcx>, expected: Ty): Ty",["self.check_expr_with_expectation(expr,ExpectHasType(expected))"],`
return self.check_expr_with_expectation(expr, ExpectHasType(expected));`);
  method("check_expr","(expr: hir.Expr<tcx>): Ty",["self.check_expr_with_expectation(expr,NoExpectation)"],`
return self.check_expr_with_expectation(expr, NoExpectation);`);
  method("check_expr_with_expectation","(expr: hir.Expr<tcx>, expected: Expectation): Ty",[
    "self.check_expr_with_expectation_and_args(expr,expected,None)"],`
return self.check_expr_with_expectation_and_args(expr, expected, None);`);
  method("check_expr_with_expectation_and_args","(expr: hir.Expr<tcx>, expected: Expectation, call_expr_and_args: Option<CallArgs>): Ty",[
    "let ty=match &expr.kind{hir::ExprKind::Path(qpath @ (hir::QPath::Resolved(..)|hir::QPath::TypeRelative(..)),)=>self.check_expr_path(qpath,expr,call_expr_and_args),_=>self.check_expr_kind(expr,expected),};let ty=self.deeply_resolve_ignoring_regions(ty);",
    "self.write_ty(expr.hir_id,ty);","ty"],`
let ty = expr.kind.tag === hir.ExprKind.Path
    ? self.check_expr_path(expr.kind.path, expr, call_expr_and_args)
    : self.check_expr_kind(expr, expected);
ty = self.deeply_resolve_ignoring_regions(ty);
self.write_ty(expr.hir_id, ty);
return ty;`);
  const {ranges,code}=expressionArms(item(impl.body,"fn","check_expr_kind").body);
  method("check_expr_kind","(expr: hir.Expr<tcx>, expected: Expectation): Ty",[
    "match expr.kind{",...ranges,"}"],`
let k = expr.kind;
switch (k.tag) {
${code}
    default: throw SyntaxError("unsupported HIR expression " + k.tag);
}`);
  method("check_expr_unop","(unop: hir.UnOp, oprnd: hir.Expr<tcx>, expected: Expectation, expr: hir.Expr<tcx>): Ty",[
    "let expected_inner=match unop{hir::UnOp::Not|hir::UnOp::Neg=>expected,hir::UnOp::Deref=>NoExpectation,};let oprnd_t=self.check_expr_with_expectation(oprnd,expected_inner);",
    "match unop{","hir::UnOp::Not=>{let oprnd_t=self.deeply_resolve_ignoring_regions_with_obligations(oprnd_t);let result=self.check_user_unop(expr,oprnd_t,unop,expected_inner);if oprnd_t.is_integral()||oprnd_t.kind()==ty::Bool{oprnd_t}else{result}}",
    "hir::UnOp::Neg=>{let oprnd_t=self.deeply_resolve_ignoring_regions_with_obligations(oprnd_t);let result=self.check_user_unop(expr,oprnd_t,unop,expected_inner);if oprnd_t.is_numeric(){oprnd_t}else{result}}}"],`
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
}`);
  method("check_expr_path","(qpath: hir.QPath<tcx>, expr: hir.Expr<tcx>, call_expr_and_args: Option<CallArgs>): Ty",[
    "let ty=self.check_qpath(qpath,expr.hir_id,expr.span,Some(expr),call_expr_and_args);","ty"],`
let ty = self.check_qpath(qpath, expr.hir_id, expr.span, Some(expr), call_expr_and_args);
return ty;`);
  method("check_expr_assign","(expr: hir.Expr<tcx>, expected: Expectation, lhs: hir.Expr<tcx>, rhs: hir.Expr<tcx>, span: Span): Ty",[
    "let expected_ty=expected.only_has_type(self);if expected_ty==Some(self.tcx.types.bool){let guar=self.expr_assign_expected_bool_error(expr,lhs,rhs,span);","}let lhs_ty=self.check_expr_with_needs(lhs,Needs::MutPlace);",
    "let rhs_ty=self.check_expr_with_hint(rhs,lhs_ty);","self.demand_coerce_diag(rhs,rhs_ty,lhs_ty,Some(lhs),AllowTwoPhase::No)",
    "self.check_lhs_assignable(lhs,E0070,span,",");","self.tcx.types.unit"],`
let expected_ty = expected.only_has_type(self);
if (expected_ty?.is_bool()) {
    return self.expr_assign_expected_bool_error(expr, lhs, rhs, span);
}
let lhs_ty = self.check_expr_with_needs(lhs, Needs.MutPlace);
let rhs_ty = self.check_expr_with_hint(rhs, lhs_ty);
self.demand_coerce_diag(rhs, rhs_ty, lhs_ty, Some(lhs), AllowTwoPhase.No);
self.check_lhs_assignable(lhs, E0070, span);
return self.tcx.types.unit;`);
  method("check_expr_tuple","(elements: readonly hir.Expr<tcx>[], expected: Expectation, expr: hir.Expr<tcx>): Ty",[
    "let elements=elements.iter().map(|e|{let ty=","self.next_ty_var(e.span)", ";self.check_expr_coercible_to_type(e,ty,None);ty});let tuple=Ty::new_tup_from_iter(self.tcx,elements);", "tuple"],`
let fields: Ty[] = [];
for (let e of elements) {
    let ty = self.next_ty_var(e.span);
    self.check_expr_coercible_to_type(e, ty, None);
    fields.push(ty);
}
let tuple = Ty.new_tup_from_iter(self.tcx, fields);
return tuple;`);
  source.push("}");out.push("}");
  return projection(file,source,out);
}
if(import.meta.main)await writeFragments([await typeckExprFragment()]);
