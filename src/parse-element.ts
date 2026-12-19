import {exp} from "../output/rustc_parse/src/parser/token_type.partial";
import {Span,DUMMY_NODE_ID} from "./ast";
import type {Parser} from "../output/rustc_parse/src/parser/ty.partial";
import {Ty,Pat,type Expr,type Param,type FnDecl} from "../output/rustc_ast/src/ast.partial";
export class Decl implements FnDecl {
  constructor(readonly inputs:Param[],readonly output:FnDecl["output"]){}
  static parse_paren_comma_seq(p:Parser){
    const params:Parameter[]=[];
    p.expect(exp.OpenParen);
    while(!p.check(exp.CloseParen)){
      const lo=p.token.span;
      const pat=p.parse_pat_no_top_alt(null,null);
      p.expect(exp.Colon);
      const ty=p.parse_ty_for_param();
      if(!(ty instanceof Ty) || !(pat instanceof Pat) || ty.kind.tag!=="Path")throw SyntaxError("expected scalar parameter");
      params.push(new Parameter(pat,ty,Span.to(lo,ty.span)));
      if(!p.eat(exp.Comma))break;
    }
    p.expect(exp.CloseParen);
    return params;
  }
}
export class Parameter implements Param {
  readonly attrs=[];
  id=DUMMY_NODE_ID;
  readonly is_placeholder=false;
  readonly has_const_keyword=false;
  constructor(readonly pat:Pat,readonly ty:Ty,readonly span:Span){}
}
// One closure body for the common FnMut site in parse_seq_to_before_tokens.
type TypeParser={parse_ty():Ty};
type ExprParser={parse_expr():Expr};
export function parseElement(kind:"Ty"):(p:TypeParser)=>Ty;
export function parseElement(kind:"Expr"):(p:ExprParser)=>Expr;
export function parseElement(kind:"Ty"|"Expr"){
  return (p:TypeParser & ExprParser)=>kind==="Expr"?p.parse_expr():p.parse_ty();
}
