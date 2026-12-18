import { expect,test } from "bun:test";
import { dataFragment,tokenFragment } from "../src/token-fragment";
import { rustTokens } from "../src/rust";
import { TokenKind as K,Token,IdentKind,Lit,LitKind,type TokenKindValue,InvisibleOrigin,skip,as_open_token_kind,as_close_token_kind,is_delim,Delimiter,open_delim,close_delim,is_punct,glue } from "../output/rustc_ast/src/token.partial";

test("AST token declarations and constructors regenerate from Rust",async()=>{
  const {target,ts}=await tokenFragment();
  expect(await Bun.file(target).text()).toBe(ts);
  const span={lo:10,hi:14};
  const ident=Token.new({tag:K.Ident,first:"名字",second:IdentKind.Normal},span);
  const lit=Token.new({tag:K.Literal,value:Lit.new(LitKind.Str,"中👩🏽‍💻",null)},span);
  expect(ident).toBeInstanceOf(Token);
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

test("opening and closing delimiters do not count as punctuation",()=>{
  const pairs=[
    [K.OpenParen,K.CloseParen,Delimiter.Parenthesis],
    [K.OpenBrace,K.CloseBrace,Delimiter.Brace],
    [K.OpenBracket,K.CloseBracket,Delimiter.Bracket],
  ] as const;
  for (const [open,close,kind] of pairs) {
    expect(open_delim(open)).toBe(kind);
    expect(close_delim(close)).toBe(kind);
    expect(open_delim(close)).toBeNull();
    expect(close_delim(open)).toBeNull();
    expect(is_punct(Token.new(open,{lo:0,hi:1}))).toBe(false);
  }
  expect(open_delim(K.Eof)).toBeNull();
});

test("glue covers the cross product of Rust punctuation kinds",()=>{
  const spellings=[
    "=","<","<=","==","!=",">=",">","&&","||","!","~","+","-","*","/","%","^","&","|","<<",">>",
    "+=","-=","*=","/=","%=","^=","&=","|=","<<=",">>=","@",".","..","...","..=",",",";",":","::",
    "->","<-","=>","#","$","?","'",
  ];
  expect(spellings.length).toBe(K.OpenParen);
  for(const [a,left] of spellings.entries()) {
    const first=Token.new(a as TokenKindValue,{lo:0,hi:left.length});
    expect(is_punct(first)).toBe(true);
    for(const [b,right] of spellings.entries()) {
      const end=left.length+right.length;
      const second=Token.new(b as TokenKindValue,{lo:left.length,hi:end});
      const result=glue(first,second);
      const expected=spellings.indexOf(left+right);
      if(expected===-1) expect(result).toBeNull();
      else expect(result).toEqual({kind:expected,span:{lo:0,hi:end}});
    }
  }
  const name=Token.new({tag:K.Ident,first:"名字",second:IdentKind.Normal},{lo:1,hi:7});
  const quote=Token.new(K.SingleQuote,{lo:0,hi:1});
  expect(glue(quote,name)).toEqual({kind:{tag:K.Lifetime,first:"'名字",second:IdentKind.Normal},span:{lo:0,hi:7}});
});

test("delimiter conversions and proc macro visibility follow token.rs",()=>{
  for(const d of [Delimiter.Parenthesis,Delimiter.Bracket,Delimiter.Brace] as const) {
    expect(skip(d)).toBe(false);
    expect(open_delim(as_open_token_kind(d))).toBe(d);
    expect(close_delim(as_close_token_kind(d))).toBe(d);
    expect(is_delim(as_close_token_kind(d))).toBe(true);
  }
  const d={tag:Delimiter.Invisible,value:InvisibleOrigin.ProcMacro} as const;
  expect(skip(d)).toBe(true);
  expect(open_delim(as_open_token_kind(d))).toEqual(d);
  expect(close_delim(as_close_token_kind(d))).toEqual(d);
  expect(is_delim(K.Eof)).toBe(false);
});
