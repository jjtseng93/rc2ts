import {item,matchArms,top} from "./fragment";
import {groupEnd} from "./rust";
import {select} from "./projection";
import {expression} from "./stmt-fragment";

// Precedence climbing for expressions without range or struct literals. The
// parser has no recovery mode for operators yet. Keep the left and right
// operand spans distinct from the token between them.
export function assocMethods(impl:string[],source:string[]){
  const out:string[]=[];
  function method(name:string,signature:string,body:string[],code:string[]){
    const fn=item(impl,"fn",name);
    source.push(fn.head.join(" ")+" { "+body.join(" ")+" }");
    out.push("    "+name+signature+" {","        let self = this;",...code.map(l=>"        "+l),"    }");
  }
  function get(name:string){return item(impl,"fn",name).body;}
  const assoc=get("parse_expr_assoc");
  method("parse_expr_assoc","(min_prec: Bound<ExprPrecedence>): PResult<Box<Expr>>",
    select(assoc,"let attrs = self.parse_outer_attributes()?;self.parse_expr_assoc_after_attrs(min_prec,attrs).map(|(expr,_)|expr)"),
    ["let { attrs } = self.parse_outer_attributes();","return self.parse_expr_assoc_after_attrs(min_prec, attrs).expr;"]);
  method("parse_expr_assoc_after_attrs","(min_prec: Bound<ExprPrecedence>, attrs: AttrVec): {expr: Expr, parsed_something: boolean}",
    select(get("parse_expr_assoc_after_attrs"),"let lhs =", "self.parse_expr_prefix(attrs)?", "; self.parse_expr_assoc_rest(min_prec,false,lhs)"),
    ["let lhs = self.parse_expr_prefix(attrs);","return self.parse_expr_assoc_rest(min_prec, false, lhs);"]);
  const b=get("parse_expr_assoc_rest");
  const head=select(b,"let mut parsed_something = false;",
    "self.expected_token_types.insert(TokenType::Operator); while let Some(op) = self.check_assoc_op() { let lhs_span = self.interpolated_or_expr_span(&lhs);",
    "let prec = op.node.precedence(); if match min_prec { Bound::Included(min_prec) => prec < min_prec, Bound::Excluded(min_prec) => prec <= min_prec, Bound::Unbounded => false, } { break; }",
    "parsed_something = true; self.bump();",
    "if op.node.is_comparison() && let Some(expr) = self.check_no_chained_comparison(&lhs, &op)? { return Ok((expr, parsed_something)); }",
    "let min_prec = match op.node.fixity() { Fixity::Right => Bound::Included(prec), Fixity::Left | Fixity::None => Bound::Excluded(prec), };",
    "let finish_parsing_bin_op = |this: &mut Self| { let rhs =", "this.parse_expr_assoc(min_prec)",
    "?; let span = this.mk_expr_sp(&lhs, lhs_span, op.span, rhs.span); Ok((rhs, span)) }; lhs = match op.node {");
  const at=b.lastIndexOf("lhs",b.indexOf("match",b.indexOf("finish_parsing_bin_op")));
  const open=top(b,"{",at),end=groupEnd(b,open);
  const operators=matchArms(b.slice(open+1,end-1)).filter(a=>["Binary","AssignOp","Assign"].includes(a.pattern[2]));
  if(operators.map(a=>a.pattern[2]).join()!=="Binary,AssignOp,Assign")throw SyntaxError("operator arms");
  const lines=["let parsed_something = false;","self.expected_token_types.insert(TokenType.Operator);",
    "for (;;) {","    let op = self.check_assoc_op();","    if (!op) break;",
    "    let lhs_span = self.interpolated_or_expr_span(lhs);","    let prec = Number(op.node.precedence());",
    "    if (min_prec && (min_prec.excluded ? prec <= min_prec.value : prec < min_prec.value)) break;",
    "    parsed_something = true;","    self.bump();",
    '    if (op.node.is_comparison() && lhs.kind.tag === "Binary" && "node" in lhs.kind.one && bin_is_comparison(lhs.kind.one.node))',
    '        throw SyntaxError("comparison operators cannot be chained at byte " + op.span.lo);',
    "    let next_prec = op.node.fixity() === Fixity.Right ? Bound.Included(prec) : Bound.Excluded(prec);",
    "    let finish_parsing_bin_op = (parser: Parser) => {",
    "        let rhs = parser.parse_expr_assoc(next_prec);",
    "        let span = parser.mk_expr_sp(lhs, lhs_span, op.span, rhs.span);",
    "        return { rhs, span };","    };"];
  for(const {value,pattern} of operators){
    const method=top(value,";",1)+1;
    select(value,"let (rhs,span) = finish_parsing_bin_op(self)?;");
    const field=pattern[2]==="Binary"?"bin_op":"aop";
    lines.push((pattern[2]==="Binary"?"    ":"    } else ")+(pattern[2]==="Assign"?"":"if (op.node."+field+" !== null) ")+"{");
    if(pattern[4])lines.push("        let "+pattern[4]+" = op.node."+field+";");
    lines.push("        let { rhs, span } = finish_parsing_bin_op(self);","        lhs = "+expression(value.slice(method,-1))+";");
  }
  lines.push("    }","}","return { expr: lhs, parsed_something };");
  method("parse_expr_assoc_rest","(min_prec: Bound<ExprPrecedence>, starts_stmt: boolean, lhs: Box<Expr>): {expr: Expr, parsed_something: boolean}",
    [...head,...operators.flatMap(a=>a.tokens),...b.slice(end-1,end+1),...select(b.slice(end),"} Ok((lhs,parsed_something))")],lines);
  method("check_assoc_op","(): Option<Spanned<AssocOp>>",select(get("check_assoc_op"),
    "let op = AssocOp::from_token(&self.token);","if let Some(op) = op { return Some(respan(self.token.span, op)); }"),
    ["let op = AssocOp.from_token(self.token);","return op ? respan(self.token.span, op) : null;"]);
  const p=get("parse_expr_prefix"),m=top(p,"{");
  const arms=matchArms(p.slice(m+1,groupEnd(p,m)-1)).filter(a=>["Bang","Minus"].includes(a.pattern[2]) || a.pattern[0]==="_");
  const dispatch=arms.map(({pattern,value})=>{
    if(pattern[0]==="_")return "else return "+expression(value.slice(1))+";";
    const op=value.join("").match(/^\|this,lo\|this.parse_expr_unary\(lo,UnOp::(\w+)\)$/);
    if(!op)throw SyntaxError("prefix");
    return "if (self.token.kind === "+expression(pattern)+") op = UnOp."+op[1]+";";
  });
  if(dispatch.length!==3)throw SyntaxError("unary operators");
  dispatch[1]="else "+dispatch[1];
  method("parse_expr_prefix","(attrs: AttrVec): PResult<Box<Expr>>",
    [...p.slice(0,m+1),...arms.flatMap(a=>a.tokens),...p.slice(groupEnd(p,m)-1)],
    ["let lo = self.token.span;","let op: UnOp;",...dispatch,
      "let { span: hi, kind } = self.parse_expr_unary(lo, op);",
      "return self.mk_expr_with_attrs(Span.to(lo, hi), kind, attrs);"]);
  method("parse_expr_prefix_common","(lo: Span): {span: Span, expr: Expr}",
    select(get("parse_expr_prefix_common"),"let attrs = self.parse_outer_attributes()?;let expr =", "self.parse_expr_prefix(attrs)", "?; let span = self.interpolated_or_expr_span(&expr); Ok((lo.to(span),expr))"),
    ["let { attrs } = self.parse_outer_attributes();","let expr = self.parse_expr_prefix(attrs);","let span = self.interpolated_or_expr_span(expr);","return { span: Span.to(lo, span), expr };"]);
  const u=get("parse_expr_unary");
  method("parse_expr_unary","(lo: Span, op: UnOp): {span: Span, kind: ExprKind}",
    select(u,"self.bump();let (span,expr) = self.parse_expr_prefix_common(lo)?;Ok((span,self.mk_unary(op,expr)))"),
    ["self.bump();","let { span, expr } = self.parse_expr_prefix_common(lo);","return new Unary(span, self.mk_unary(op, expr));"]);
  method("interpolated_or_expr_span","(expr: Expr): Span",select(get("interpolated_or_expr_span"),
    "match self.prev_token.kind { token::NtIdent(..) | token::NtLifetime(..) => self.prev_token.span,", "_ => expr.span, }"),
    ["let kind = tag(self.prev_token.kind);",'if (kind === token.NtIdent || kind === token.NtLifetime) return self.prev_token.span;', "return expr.span;"]);
  const tuple=get("parse_expr_tuple_parens");
  method("parse_expr_tuple_parens","(): PResult<Box<Expr>>",select(tuple,
    "let lo = self.token.span; self.expect(exp!(OpenParen))?; let (es,trailing_comma) =",
    "self.parse_seq_to_end(exp!(CloseParen), SeqSep::trailing_allowed(exp!(Comma)), |p| p.parse_expr_res(restrictions.intersection(Restrictions::ALLOW_LET)), )",
    "; let kind = if es.len() == 1 && matches!(trailing_comma, Trailing::No) { ExprKind::Paren(es.into_iter().next().unwrap()) } else { ExprKind::Tup(es) }; let expr = self.mk_expr(lo.to(self.prev_token.span),kind);","expr"),
    ["let lo = self.token.span;","self.expect(exp.OpenParen);",'let [es, trailing_comma] = self.parse_seq_to_end(exp.CloseParen, SeqSep.trailing_allowed(exp.Comma), parseElement("Expr"));',
    "let kind = es.length === 1 && trailing_comma === Trailing.No ? ExprKind.Paren(es[0]) : ExprKind.Tup(es);",
    "let expr = self.mk_expr(Span.to(lo, self.prev_token.span), kind);","return expr;"]);
  method("mk_expr_sp","(lhs: Box<Expr>, lhs_span: Span, op_span: Span, rhs_span: Span): Span",
    select(get("mk_expr_sp"),"lhs_span",".to(op_span).to(rhs_span)"),["return Span.to(Span.to(lhs_span, op_span), rhs_span);"]);
  return out;
}
