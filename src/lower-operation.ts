import {item,matchArms} from "./fragment";
import {methods,select} from "./projection";

export function lowerOperationArms(b:string[],start:number){
  const paren=select(b.slice(0,start),"match &e.kind {ExprKind::Paren(ex)=>{let mut ex=self.lower_expr_mut(ex);",
    "if e.span.contains(ex.span){ex.span=self.lower_span(e.span.with_ctxt(ex.span.ctxt()));}",
    "return ex;}","}");
  const binary=select(b.slice(start),
    "ExprKind::Binary(binop,lhs,rhs)=>{let binop=self.lower_binop(*binop);let lhs=self.lower_expr(lhs);let rhs=self.lower_expr(rhs);hir::ExprKind::Binary(binop,lhs,rhs)}",
    "ExprKind::Unary(op,ohs)=>{let op=self.lower_unop(*op);let ohs=self.lower_expr(ohs);hir::ExprKind::Unary(op,ohs)}",
    "ExprKind::Lit(token_lit)=>hir::ExprKind::Lit(self.lower_lit(token_lit,e.span)),");
  const assign=select(b.slice(start),
    "ExprKind::Assign(el,er,span)=>self.lower_expr_assign(el,er,*span,e.span),",
    "ExprKind::AssignOp(op,el,er)=>hir::ExprKind::AssignOp(self.lower_assign_op(*op),self.lower_expr(el),self.lower_expr(er),),");
  const tuple=select(b.slice(start),"ExprKind::Tup(elts)=>hir::ExprKind::Tup(self.lower_exprs(elts)),");
  return {paren,binary,assign,tuple};
}
export function lowerOperations(body:string[],source:string[],out:string[]){
  const method=methods(body,source,out);
  method("lower_lit","(token_lit: token.Lit, span: Span): hir.Lit",[
    "let lit_kind=match LitKind::from_token_lit(*token_lit){Ok(lit_kind)=>lit_kind,","};respan(self.lower_span(span),lit_kind)"],`
let lit_kind = LitKind.from_token_lit(token_lit);
return respan(self.lower_span(span), lit_kind);`);
  const un=item(body,"fn","lower_unop"),arms=matchArms(un.body.slice(3,-1));
  if(un.body.slice(0,3).join("")!=="matchu{" || arms.some(a=>a.value.join("")!=="hir::"+a.pattern.join("")))throw SyntaxError("lower_unop");
  // Both layers re-export rustc_ast::UnOp.
  method("lower_unop","(u: UnOp): hir.UnOp",[un.body.join(" ")],"return u;");
  for(const [name,ty,arg] of [["lower_binop","BinOp","b"],["lower_assign_op","AssignOp","a"]]){
    method(name,"("+arg+": "+ty+"): "+ty,["Spanned{node:"+arg+".node,span:self.lower_span("+arg+".span)}"],
      "return { node: "+arg+".node, span: self.lower_span("+arg+".span) };");
  }
  method("lower_expr_assign","(lhs: Expr, rhs: Expr, eq_sign_span: Span, whole_span: Span): hir.ExprKind<hir>",[
    "if is_ordinary(self,lhs){return hir::ExprKind::Assign(self.lower_expr(lhs),self.lower_expr(rhs),self.lower_span(eq_sign_span),);}"],`
return hir.ExprKind.Assign(self.lower_expr(lhs), self.lower_expr(rhs), self.lower_span(eq_sign_span));`);
}
