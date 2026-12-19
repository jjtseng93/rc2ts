import {item} from "./fragment";
import {macroUses} from "./mbe-fragment";
import {methods,projection,upstream,writeFragments} from "./projection";

export async function checksFragment(input?:string){
  const file="rustc_hir_typeck/src/fn_ctxt/checks",t=await upstream(file,input),impl=item(t,"impl","FnCtxt");
  const source=macroUses(t,["hir","HirId","Ty","ast","Declaration","CoerceMany","AllowTwoPhase","Span","Expectation","FnCtxt","GatherLocalsVisitor"]);
  source.push(impl.head.join(" ")+" {");
  const out=['import { Scalar, byte_str, hir, HirId, Ty, Expectation, Declaration, None, Some, ast, CoerceMany, GatherLocalsVisitor, Span, AllowTwoPhase, E0061 } from "../../../../src/typeck";',
    'import { FnCtxt as Base } from "../op.partial";',"",
    "export abstract class FnCtxt<tcx = unknown> extends Base {"];
  const method=methods(impl.body,source,out);
  method("check_argument_types","(call_span: Span, call_expr: hir.Expr<tcx>, formal_input_tys: readonly Ty[], formal_output: Ty, expectation: Expectation, provided_args: readonly hir.Expr<tcx>[])",[
    "let mut err_code=E0061;",
    "let expected_input_tys=", "formal_input_tys.clone()", ";let minimum_input_count=expected_input_tys.len();let provided_arg_count=provided_args.len();",
    "let demand_compatible=|idx|{let formal_input_ty:Ty<'tcx> =formal_input_tys[idx];let expected_input_ty:Ty<'tcx> =expected_input_tys[idx];let provided_arg:&hir::Expr<'tcx> =&provided_args[idx];",
    "let expectation=Expectation::rvalue_hint(self,expected_input_ty);let checked_ty=", "self.check_expr_with_expectation(provided_arg,expectation)", ";",
    "let coerced_ty=expectation.only_has_type(self).unwrap_or(formal_input_ty);let coerced_ty=self.deeply_resolve_ignoring_regions_with_obligations(coerced_ty);",
    "self.coerce(provided_arg,checked_ty,coerced_ty,AllowTwoPhase::Yes,None)", "};",
    "let mut call_appears_satisfied=", "provided_arg_count==minimum_input_count", ";",
    "for(idx,arg) in provided_args.iter().enumerate(){","if idx>=minimum_input_count{continue;}","demand_compatible(idx);","}",
    "for arg in provided_args.iter().skip(minimum_input_count){let arg_ty=self.check_expr(arg);","}","if !call_appears_satisfied{","self.report_arg_errors(","provided_args,","err_code,","call_span,call_expr,",");}"],`
let err_code = E0061;
let expected_input_tys = formal_input_tys;
let minimum_input_count = expected_input_tys.length;
let provided_arg_count = provided_args.length;
let demand_compatible = (idx: number) => {
    let formal_input_ty: Ty = Ty.require(formal_input_tys[idx]);
    let expected_input_ty: Ty = Ty.require(expected_input_tys[idx]);
    let provided_arg: hir.Expr<tcx> = provided_args[idx];
    let expectation = Expectation.rvalue_hint(self, expected_input_ty);
    let checked_ty = self.check_expr_with_expectation(provided_arg, expectation);
    let coerced_ty = expectation.only_has_type(self) ?? formal_input_ty;
    coerced_ty = self.deeply_resolve_ignoring_regions_with_obligations(coerced_ty);
    self.coerce(provided_arg, checked_ty, coerced_ty, AllowTwoPhase.Yes, None);
};
let call_appears_satisfied = provided_arg_count === minimum_input_count;
for (let idx = 0; idx < provided_args.length; idx++) {
    if (idx >= minimum_input_count) continue;
    demand_compatible(idx);
}
for (let arg of provided_args.slice(minimum_input_count)) {
    self.check_expr(arg);
}
if (!call_appears_satisfied) {
    self.report_arg_errors(minimum_input_count, provided_args, err_code, call_span, call_expr);
}`);
  method("check_expr_lit","(lit: hir.Lit, lint_id: HirId, expected: Expectation): Ty",[
    "let tcx=self.tcx;match lit.node{ast::LitKind::Str(..)=>Ty::new_static_str(tcx),",
    "ast::LitKind::ByteStr(ref v,_)=>Ty::new_imm_ref(tcx,tcx.lifetimes.re_static,Ty::new_array(tcx,tcx.types.u8,v.as_byte_str().len() as u64),),",
    "ast::LitKind::Int(_,ast::LitIntType::Signed(t))=>Ty::new_int(tcx,t),ast::LitKind::Int(_,ast::LitIntType::Unsigned(t))=>Ty::new_uint(tcx,t),",
    "ast::LitKind::Int(i,ast::LitIntType::Unsuffixed)=>{let opt_ty=expected.to_option(self).and_then(|ty|match ty.kind(){ty::Int(_)|ty::Uint(_)=>Some(ty),",
    "_=>None,});opt_ty.unwrap_or_else(||self.next_int_var())}",
    "ast::LitKind::Float(_,ast::LitFloatType::Suffixed(t))=>Ty::new_float(tcx,t),ast::LitKind::Float(_,ast::LitFloatType::Unsuffixed)=>{let opt_ty=expected.to_option(self).and_then(|ty|match ty.kind(){ty::Float(_)=>Some(ty),",
    "_=>None,});opt_ty.unwrap_or_else(||self.next_float_var(lit.span,Some(lint_id)))}ast::LitKind::Bool(_)=>tcx.types.bool,","}"],`
let tcx = self.tcx;
let node = lit.node;
if (!(node instanceof Scalar)) throw TypeError();
switch (node.tag) {
    case ast.LitKind.Str: return Ty.new_static_str(tcx);
    case ast.LitKind.ByteStr: {
        let v = node.first;
        return Ty.new_imm_ref(
            tcx, tcx.lifetimes.re_static, Ty.new_array(tcx, tcx.types.u8, byte_str(v).length),
        );
    }
    case ast.LitKind.Int: {
        let t = node.second;
        if (typeof t === "string" && t.startsWith("i")) return Ty.new_int(tcx, t);
        if (t !== ast.LitIntType.Unsuffixed) return Ty.new_uint(tcx, t);
        let opt_ty = expected.to_option(self);
        if (!opt_ty?.is_integral()) opt_ty = None;
        return opt_ty ?? self.next_int_var();
    }
    case ast.LitKind.Float: {
        let t = node.second;
        if (t !== ast.LitFloatType.Unsuffixed) return Ty.new_float(tcx, t);
        let opt_ty = expected.to_option(self);
        if (!opt_ty?.is_floating_point()) opt_ty = None;
        return opt_ty ?? self.next_float_var(lit.span, Some(lint_id));
    }
    case ast.LitKind.Bool: return tcx.types.bool;
}`);
  method("check_decl_initializer","(hir_id: HirId, pat: hir.Pat<tcx>, init: hir.Expr<tcx>): Ty",[
    "let local_ty=self.local_ty(init.span,hir_id);","self.check_expr_coercible_to_type(init,local_ty,None)"],`
let local_ty = self.local_ty(init.span, hir_id);
return self.check_expr_coercible_to_type(init, local_ty, None);`);
  method("check_decl","(decl: Declaration): Ty",[
    "let decl_ty=self.local_ty(decl.span,decl.hir_id);if let Some(init)=decl.init{let init_ty=self.check_decl_initializer(decl.hir_id,decl.pat,init);",
    "}let(origin_expr,ty_span)=match(decl.ty,decl.init){(Some(ty),_)=>(None,Some(ty.span)),(_,Some(init))=>{(Some(init),Some(init.span.find_ancestor_inside(decl.span).unwrap_or(init.span))) }_ => (None,None),};",
    "self.check_pat_top(decl.pat,decl_ty,ty_span,origin_expr,Some(decl.origin));","decl_ty"],`
let decl_ty = self.local_ty(decl.span, decl.hir_id);
if (decl.init) {
    let init = decl.init;
    self.check_decl_initializer(decl.hir_id, decl.pat, init);
}
let origin_expr: Declaration["init"] = None, ty_span: Span | null = None;
if (decl.ty) {
    let ty = decl.ty;
    ty_span = Some(ty.span);
} else if (decl.init) {
    let init = decl.init;
    origin_expr = Some(init);
    ty_span = Some(init.span);
}
self.check_pat_top(decl.pat, decl_ty, ty_span, origin_expr, Some(decl.origin));
return decl_ty;`);
  method("check_decl_local","(local: hir.LetStmt<tcx>)",[
    "GatherLocalsVisitor::gather_from_local(self,local);let ty=self.check_decl(local.into());self.write_ty(local.hir_id,ty);"],`
GatherLocalsVisitor.gather_from_local(self, local);
let ty = self.check_decl(new Declaration(local));
self.write_ty(local.hir_id, ty);`);
  method("check_stmt","(stmt: hir.Stmt<tcx>)",[
    "match stmt.kind{hir::StmtKind::Let(l)=>{self.check_decl_local(l);}hir::StmtKind::Item(_)=>{}hir::StmtKind::Expr(expr)=>{self.check_expr_has_type_or_error(expr,self.tcx.types.unit,",
    ");}hir::StmtKind::Semi(expr)=>{let ty=self.check_expr(expr);self.check_place_expr_if_unsized(ty,expr);}}"],`
let kind = stmt.kind;
switch (kind.tag) {
    case hir.StmtKind.Let: self.check_decl_local(kind.local); break;
    case hir.StmtKind.Item: break;
    case hir.StmtKind.Expr: self.check_expr_has_type_or_error(kind.statement, self.tcx.types.unit); break;
    case hir.StmtKind.Semi: {
        let expr = kind.statement;
        let ty = self.check_expr(expr);
        self.check_place_expr_if_unsized(ty, expr);
        break;
    }
}`);
  method("check_expr_block","(blk: hir.Block<tcx>, expected: Expectation): Ty",[
    "let coerce_to_ty=expected.coercion_target_type(self,blk.span);let coerce=CoerceMany::new(coerce_to_ty);",
    "for s in blk.stmts{self.check_stmt(s);}let tail_expr_ty=blk.expr.map(|expr|(expr,self.check_expr_with_expectation(expr,expected)));",
    "if let Some((tail_expr,tail_expr_ty))=tail_expr_ty{let span=self.get_expr_coercion_span(tail_expr);",
    "coerce.coerce_inner(self,&cause,Some(tail_expr),tail_expr_ty,",");}else{","let mut sp=blk.span;","coerce.coerce_forced_unit(self,&self.misc(sp),",");}",
    "let ty=ctxt.coerce.unwrap().complete(self);self.write_ty(blk.hir_id,ty);ty"],`
let coerce_to_ty = expected.coercion_target_type(self, blk.span);
let coerce = CoerceMany.new(coerce_to_ty);
for (let s of blk.stmts) {
    self.check_stmt(s);
}
if (blk.expr) {
    let tail_expr = blk.expr;
    let tail_expr_ty = self.check_expr_with_expectation(tail_expr, expected);
    let span = self.get_expr_coercion_span(tail_expr);
    coerce.coerce_inner(self, span, Some(tail_expr), tail_expr_ty);
} else {
    let sp = blk.span;
    coerce.coerce_forced_unit(self, sp);
}
let ty = coerce.complete(self);
self.write_ty(blk.hir_id, ty);
return ty;`);
  source.push("}");out.push("}");
  return projection(file,source,out);
}
if(import.meta.main)await writeFragments([await checksFragment()]);
