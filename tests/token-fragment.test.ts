import { expect,test } from "bun:test";
import { dataFragment,tokenFragment } from "../src/token-fragment";
import { rustTokens } from "../src/rust";
import { TokenKind as K,Token,IdentKind,Lit,LitKind,type TokenKindValue } from "../output/rustc_ast/src/token.partial";

test("AST token declarations and constructors regenerate from Rust",async()=>{
  const {target,ts}=await tokenFragment();
  expect(await Bun.file(target).text()).toBe(ts);
  const span={lo:10,hi:14};
  const ident=Token.new({tag:K.Ident,first:"名字",second:IdentKind.Normal},span);
  const lit=Token.new({tag:K.Literal,value:Lit.new(LitKind.Str,"中👩🏽‍💻",null)},span);
  expect(ident.kind).toEqual({tag:K.Ident,first:"名字",second:IdentKind.Normal});
  expect(lit.kind).toEqual({tag:K.Literal,value:{kind:LitKind.Str,symbol:"中👩🏽‍💻",suffix:null}});
  expect(Token.new(K.OpenParen,span).kind).toBe(K.OpenParen);
});

test("tuple variants follow source order and type paths",()=>{
  const render=(rs:string)=>dataFragment(rustTokens(rs),["Example"],[],"target.ts",p=>p.join("_")).ts;
  const ts=render("pub enum Example { A, B(other::Item, u8), C, D(u8,u8,u8) }");
  expect(ts).toContain("    A,\n    B,\n    C,\n    D,");
  expect(ts).toContain("B: [other_Item, u8]");
  expect(ts).toContain("D: [u8, u8, u8]");
  expect(()=>render("pub enum Example { A(u8,u8,u8,u8) }")).toThrow();
  expect(()=>render("pub enum Example { A=1, B }")).toThrow();
});

function rejectedShapes() {
  // @ts-expect-error A discriminant alone cannot carry a symbol.
  const missing:TokenKindValue=K.Ident;
  // @ts-expect-error Ident requires both fields.
  const incomplete:TokenKindValue={tag:K.Ident,first:"main"};
  // @ts-expect-error Literal takes Lit rather than a string.
  const invalid:TokenKindValue={tag:K.Literal,value:"text"};
  return [missing,incomplete,invalid];
}
