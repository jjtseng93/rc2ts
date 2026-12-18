import { Ident } from "../src/parse-compat";
import { expect,test } from "bun:test";
import { dataFragment,tokenFragment } from "../src/token-fragment";
import { rustTokens } from "../src/rust";
import { TokenKind as K,Token,IdentKind,Lit,LitKind,type TokenKindValue,InvisibleOrigin,skip,as_open_token_kind,as_close_token_kind,is_delim,Delimiter,open_delim,close_delim,is_punct,glue,break_two_token_op } from "../output/rustc_ast/src/token.partial";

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
      else expect(result).toEqual(Token.new(expected as TokenKindValue,{lo:0,hi:end}));
    }
  }
  const name=Token.new({tag:K.Ident,first:"名字",second:IdentKind.Normal},{lo:1,hi:7});
  const quote=Token.new(K.SingleQuote,{lo:0,hi:1});
  expect(glue(quote,name)).toEqual(Token.new({tag:K.Lifetime,first:"'名字",second:IdentKind.Normal},{lo:0,hi:7}));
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

test("keyword checks distinguish raw, normal and forced identifiers",()=>{
  const span={lo:4,hi:6};
  for (const kind of [IdentKind.Raw,IdentKind.Normal,IdentKind.ForcedKeyword]) {
    const tok=Token.new({tag:K.Ident,first:"fn",second:kind},span);
    expect(tok.is_keyword("fn")).toBe(kind!==IdentKind.Raw);
    expect(tok.is_keyword("if")).toBe(false);
    expect(tok.is_forced_keyword("fn")).toBe(kind===IdentKind.ForcedKeyword);
    expect(tok.is_ident_named("fn")).toBe(true);
    expect(tok.ident()?.id.span).toEqual(span);
    expect(tok.is_lifetime()).toBe(false);
  }
  const id=Ident.new("名字",{lo:90,hi:96});
  const tok=Token.new({tag:K.NtIdent,first:id,second:IdentKind.Normal},span);
  expect(tok.ident()?.id).toEqual(id);
  expect(Token.new({tag:K.NtLifetime,first:id,second:IdentKind.Normal},span).lifetime()?.id).toEqual(id);
  expect(Token.dummy().kind).toBe(K.Question);
  expect(Token.dummy().is_ident()).toBe(false);
  expect(Token.dummy().is_keyword("fn")).toBe(false);
});

test("compound operators retain the split width and direction from TokenKind",()=>{
  expect(break_two_token_op(K.ShlEq,1)).toEqual([K.Lt,K.Le]);
  expect(break_two_token_op(K.ShlEq,2)).toEqual([K.Shl,K.Eq]);
  expect(break_two_token_op(K.DotDotEq,1)).toBeNull();
  expect(break_two_token_op(K.DotDotEq,2)).toEqual([K.DotDot,K.Eq]);
  expect(break_two_token_op(K.PathSep,1)).toEqual([K.Colon,K.Colon]);
  expect(break_two_token_op(K.Lt,1)).toBeNull();
  expect(()=>break_two_token_op(K.Le,3)).toThrow(RangeError);
});
