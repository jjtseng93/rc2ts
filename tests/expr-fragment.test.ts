import {expect,test} from "bun:test";
import {exprFragment} from "../src/expr-fragment";
import {Session,CompilerInput,StripTokens,new_parser_from_source_str} from "../src/interface";
import {exp} from "../src/quoted";
import {Expr} from "../output/rustc_ast/src/ast.partial";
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
  for(const text of ["{a(b c);}","{a.b();}","{f(x) + y;}","{a(,);}"])
    expect(()=>parser(text).parse_block()).toThrow();
});
