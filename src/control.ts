import type {Parser} from "../output/rustc_parse/src/parser/expr.partial";
import {exp} from "../output/rustc_parse/src/parser/token_type.partial";
import {BindingMode,BinOpKind,BlockCheckMode,Expr,ExprKind,LocalKind,Pat,PatKind,Path,Stmt,StmtKind} from "../output/rustc_ast/src/ast.partial";
import {Ident} from "../output/rustc_span/src/symbol.partial";
import {Span,DUMMY_NODE_ID} from "./ast";

// Private names cannot be spelled as Rust identifiers. Preserve each operand
// as an expression until MIR so calls in untaken branches never run.
function path(p:Parser,ident:Ident){
  return p.mk_expr(ident.span,ExprKind.Path(null,Path.from_ident(ident)));
}
function flow(p:Parser,lo:Span,name:string,args:Expr[]):Expr{
  const fun=path(p,Ident.new("$"+name,lo));
  return p.mk_expr(Span.to(lo,p.prev_token.span),p.mk_call(fun,args));
}
function block(p:Parser){
  if(!p.check(exp.OpenBrace))throw SyntaxError("expected block at byte "+p.token.span.lo);
  return p.parse_expr_block(null,p.token.span,BlockCheckMode.Default);
}
export function parse_expr_if(p:Parser,lo:Span):Expr{
  const args=[p.parse_expr(),block(p)];
  if(p.eat_keyword(exp.Else)){
    const start=p.token.span;
    args.push(p.eat_keyword(exp.If)?parse_expr_if(p,start):block(p));
  }
  return flow(p,lo,"if",args);
}
export function parse_expr_while(p:Parser,lo:Span){
  const test=p.parse_expr(),body=block(p);
  const branch=flow(p,lo,"if",[test,body,flow(p,lo,"break",[])]);
  return flow(p,lo,"while",[branch]);
}
export function parse_expr_loop(p:Parser,lo:Span){return flow(p,lo,"loop",[block(p)]);}
export function parse_expr_continue(p:Parser,lo:Span){return flow(p,lo,"continue",[]);}
function value(p:Parser){
  return p.check(exp.Semi)||p.check(exp.CloseBrace)||p.check(exp.Comma)||p.check(exp.CloseParen)?[]:[p.parse_expr()];
}
export function parse_expr_return(p:Parser,lo:Span){return flow(p,lo,"return",value(p));}
export function parse_expr_break(p:Parser,lo:Span){return flow(p,lo,"break",value(p));}

// A scoped binding evaluates the scrutinee once. Each arm becomes a lazy
// conditional, sharing the ordinary binary operator and block lowering.
export function parse_expr_match(p:Parser,lo:Span):Expr{
  const init=p.parse_expr();
  const ident=Ident.new("$match"+lo.lo,init.span);
  const pat=new Pat(DUMMY_NODE_ID,PatKind.Ident(BindingMode.NONE,ident,null),init.span);
  const local=StmtKind.Let({id:DUMMY_NODE_ID,super_:null,pat,ty:null,kind:LocalKind.Init(init),
    span:init.span,colon_sp:null,attrs:[],tokens:null});
  const conditions:Expr[]=[],values:Expr[]=[];
  let fallback:Expr|null=null;
  p.expect(exp.OpenBrace);
  let yes=false,no=false;
  while(!p.check(exp.CloseBrace)){
    if(fallback)throw SyntaxError("unreachable match arm");
    let cond:Expr|null=null;
    if(!p.eat_keyword(exp.Underscore)){
      p.eat(exp.Or);
      do{
        const span=p.token.span;
        const truth=p.token.is_keyword("true"),falsity=p.token.is_keyword("false");
        const lit=p.parse_literal_maybe_minus();
        const test=p.mk_expr(span,p.mk_binary({span,node:BinOpKind.Eq},path(p,ident),lit));
        cond=cond?p.mk_expr(span,p.mk_binary({span,node:BinOpKind.Or},cond,test)):test;
        yes ||= truth;
        no ||= falsity;
      }while(p.eat(exp.Or));
    }
    p.expect(exp.FatArrow);
    const body=p.parse_expr();
    if(cond){conditions.push(cond);values.push(body);}
    else fallback=body;
    if(!p.eat(exp.Comma) && body.kind.tag!=="Block" && !p.check(exp.CloseBrace))throw SyntaxError("expected comma in match");
  }
  p.expect(exp.CloseBrace);
  if(!fallback){
    if(!(yes && no))throw SyntaxError("E0004: non-exhaustive patterns");
    // Retain both boolean tests for type checking, even in a single or-pattern.
    fallback=flow(p,lo,"unreachable",[]);
  }
  for(let i=values.length-1;i>=0;i--)fallback=flow(p,lo,"if",[conditions[i],values[i],fallback]);
  const span=Span.to(lo,p.prev_token.span);
  const stmts=[new Stmt(DUMMY_NODE_ID,local,init.span),new Stmt(DUMMY_NODE_ID,StmtKind.Expr(fallback),span)];
  return p.mk_expr(span,ExprKind.Block({stmts,id:DUMMY_NODE_ID,rules:BlockCheckMode.Default,span},null));
}
