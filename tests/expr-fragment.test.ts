import {expect,test} from "bun:test";
import {exprFragment} from "../src/expr-fragment";
import {Session,CompilerInput,StripTokens,new_parser_from_source_str} from "../src/interface";
import {exp} from "../src/quoted";
import {Parser} from "../src/quoted";
import {TokenStream,TokenTree} from "../output/rustc_ast/src/tokenstream.partial";
import {Vec} from "../src/stream";
import {LitKind,Lit,TokenKind} from "../output/rustc_ast/src/token.partial";
import {Expr,UnOp} from "../output/rustc_ast/src/ast.partial";
import {Pair} from "../src/stream";
import {literal} from "../src/matcher";

function parser(text:string) {
  const sess=new Session({input:CompilerInput.Str("input",text)});
  return new_parser_from_source_str(sess.psess,"input",text,StripTokens.Nothing);
}

test("expression constructors and spans follow the Rust source",async()=>{
  const {target,ts}=await exprFragment();
  expect(await Bun.file(target).text()).toBe(ts);
  const rust=await Bun.file("compiler/rustc_parse/src/parser/expr.rs").text();
  const changed=await exprFragment(rust.replace("ExprKind::Call(f, args)","ExprKind::Call(g, args)"));
  expect(changed.ts).toContain("ExprKind.Call(g, args)");
},20000);

test("path calls preserve nested macro tokens, a trailing comma and UTF-8 byte positions",()=>{
  const text='模組::輸出(fmt!("中文👩🏽‍💻"), other(x),)';
  const p=parser(text),expr=p.parse_expr();
  expect(expr).toBeInstanceOf(Expr);
  expect(expr.span).toEqual({lo:0,hi:Buffer.byteLength(text)});
  expect(p.check(exp.Eof)).toBe(true);
  const kind=expr.kind;
  if(kind.tag!=="Call" || kind.fun.kind.tag!=="Path")throw Error("call");
  expect(kind.fun.kind.second.segments.map(s=>s.ident.name)).toEqual(["模組","輸出"]);
  expect(kind.args).toHaveLength(2);
  const [first,second]=kind.args;
  if(first.kind.tag!=="MacCall" || second.kind.tag!=="Call")throw Error("args");
  const tt=first.kind.mac.args.tokens.get(0);
  if(!(tt instanceof Pair))throw Error("token");
  expect(literal(tt.first.kind)?.symbol).toBe("中文👩🏽‍💻");
  expect(second.kind.args[0].kind.tag).toBe("Path");
});

test("calls can be chained, terminated or left as a tail expression",()=>{
  const block=parser("{m(); f()(x)}").parse_block();
  const [stmt,tail]=block.stmts;
  if(stmt.kind.tag!=="Semi" || tail.kind.tag!=="Expr")throw Error("stmt");
  expect(stmt.kind.expr.kind.tag).toBe("Call");
  expect(stmt.span.hi).toBe(stmt.kind.expr.span.hi+1);
  if(tail.kind.expr.kind.tag!=="Call")throw Error("tail");
  expect(tail.kind.expr.kind.fun.kind.tag).toBe("Call");
  for(const text of ["{a(b c);}","{a.b();}","{f(x) + ;}","{a(,);}"])
    expect(()=>parser(text).parse_block()).toThrow();
});

test("string parsing keeps the original spelling and UTF-8 byte span",()=>{
  for(const [text,symbol] of [['"中👩🏽‍💻\\n"','中👩🏽‍💻\\n'],['"中文字🙂"','中文字🙂']]){
    const p=parser("  "+text+",");
    const expr=p.parse_literal_maybe_minus();
    expect(expr.span).toEqual({lo:2,hi:2+Buffer.byteLength(text)});
    if(expr.kind.tag!=="Lit")throw Error("literal");
    expect(expr.kind.lit.symbol).toBe(symbol);
    expect(expr.kind.lit.kind).toEqual(LitKind.Str);
    expect(p.check(exp.Comma)).toBe(true);
    expect(parser(text).parse_expr().kind).toEqual(expr.kind);
  }
});

test("a minus has its own span and missing literals leave the next token untouched",()=>{
  const trees=new Vec<TokenTree>();
  trees.push(TokenTree.token_alone(TokenKind.Minus,{lo:0,hi:1}));
  trees.push(TokenTree.token_alone({tag:TokenKind.Literal,value:Lit.new(LitKind.Integer,"42",null)},{lo:1,hi:3}));
  const expr=Parser.new(parser("").psess,TokenStream.new(trees),null).parse_literal_maybe_minus();
  if(expr.kind.tag!=="Unary")throw Error("unary");
  expect(expr.kind.op).toBe(UnOp.Neg);
  expect(expr.span).toEqual({lo:0,hi:3});
  expect(expr.kind.operand.span).toEqual({lo:1,hi:3});
  expect(expr.kind.operand.kind.tag).toBe("Lit");
  const p=parser("f()");
  expect(p.parse_opt_token_lit()).toBeNull();
  expect(()=>p.parse_token_lit()).toThrow();
  expect(p.parse_expr().kind.tag).toBe("Call");
});

test("a raw string token retains the delimiter count and symbol through the parser",()=>{
  const value=Lit.new({tag:LitKind.StrRaw,value:2},'a"#中🙂',null);
  const span={lo:0,hi:Buffer.byteLength('r##"a"#中🙂"##')};
  const stream=TokenStream.token_alone({tag:TokenKind.Literal,value},span);
  const p=Parser.new(parser("").psess,stream,null);
  const expr=p.parse_literal_maybe_minus();
  if(expr.kind.tag!=="Lit")throw Error("literal");
  expect(expr.kind.lit).toEqual(value);
  expect(expr.span).toEqual(span);
  expect(p.check(exp.Eof)).toBe(true);
});

import {bin_as_str,assign_as_str} from "../output/rustc_ast/src/ast.partial";
function tree(expr:Expr):string {
  const k=expr.kind;
  switch(k.tag){
    case "Paren":return tree(k.inner);
    case "Unary":return (k.op===UnOp.Neg?"-":"!")+tree(k.operand);
    case "Lit":return k.lit.symbol;
    case "Path":return k.second.segments[0].ident.name;
    case "Binary":return "("+tree(k.two)+bin_as_str(k.one.node)+tree(k.three)+")";
    case "AssignOp":return "("+tree(k.two)+assign_as_str(k.one.node)+tree(k.three)+")";
    case "Assign":return "("+tree(k.two)+"="+tree(k.three)+")";
    default:throw Error("unexpected tree "+k.tag);
  }
}
test("Rust precedence, unary operators, grouping and right associative assignments",()=>{
  for(const [input,expected] of [
    ["1+2*3","(1+(2*3))"],["(1+2)*3","((1+2)*3)"],["-1-2-3","((-1-2)-3)"],
    ["x=y=7","(x=(y=7))"],["x+=-y*2","(x+=(-y*2))"],["x<<=1+2","(x<<=(1+2))"],
    ["!true||false&&x!=0","(!true||(false&&(x!=0)))"],
    ["1+2==3","((1+2)==3)"],["(1<2)==true","((1<2)==true)"],
    ["值/*👩🏽‍💻*/+2<<3&4^5|6","(((((值+2)<<3)&4)^5)|6)"]
  ]){
    const p=parser(input),e=p.parse_expr();
    expect(p.check(exp.Eof)).toBeTrue();
    expect(e.span).toEqual({lo:0,hi:Buffer.byteLength(input)});
    expect(tree(e)).toBe(expected);
  }
  for(const text of ["1<2<3","1==2!=3"])expect(()=>parser(text).parse_expr()).toThrow("cannot be chained");
  for(const text of ["1+","--","(1 2)","1+*2"])expect(()=>parser(text).parse_expr()).toThrow();
});
