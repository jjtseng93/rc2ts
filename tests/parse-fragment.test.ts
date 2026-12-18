import {expect,test} from "bun:test";
import { parseFragment,parseSource } from "../src/parse-fragment";
import { renderCursor } from "../src/cursor-methods";
import { rustTokens } from "../src/rust";
import { ParseSess,utf8,type Span } from "../src/parse-compat";
import { Lexer } from "../output/rustc_parse/src/lexer/mod.partial";
import { Cursor,FrontmatterAllowed } from "../output/rustc_lexer/src/lib.partial";
import { TokenKind as K,Token,IdentKind,LitKind,type TokenKindValue } from "../output/rustc_ast/src/token.partial";

function lexer(text:string,override:Span|null=null) {
  return new Lexer(new ParseSess(),8,8,text,Cursor.new(text,FrontmatterAllowed.Yes),override);
}

test("regenerate the parser lexer and follow modified upstream arms and prefix lengths",async()=>{
  const {target,ts}=await parseFragment();
  expect(await Bun.file(target).text()).toBe(ts);
  const text=await Bun.file(import.meta.dir+"/../compiler/rustc_parse/src/lexer/mod.rs").text();
  const edited=text.replace("TokenKind::Semi => token::Semi","TokenKind::Semi => token::Comma")
    .replace("token::Str, Mode::Str, start, end, 1, 1","token::Str, Mode::Str, start, end, 2, 1");
  const changed=renderCursor(parseSource(rustTokens(edited)),{
    ast:"ast",lexer:"lexer",compat:"compat",variant:path=>["Str","Err"].includes(path.at(-1)!)?"LitKind":"TokenKind",
  });
  expect(changed).toContain("rustc_lexer.TokenKind.Semi, token.Comma,");
  expect(changed).toContain("self.cook_quoted(LitKind.Str, Mode.Str, start, end, 2, 1)");
});

test("rustc_parse consumes all non-whitespace tokens and their absolute byte spans",async()=>{
  const text=await Bun.file(import.meta.dir+"/../examples/hello.rs").text();
  const input=lexer(text);
  const ident=(first:string):TokenKindValue=>({tag:K.Ident,first,second:IdentKind.Normal});
  const expected:[TokenKindValue,number,number,boolean][]=[
    [ident("fn"),8,10,false],[ident("main"),11,15,true],[K.OpenParen,15,16,false],
    [K.CloseParen,16,17,false],[K.OpenBrace,18,19,true],[ident("println"),24,31,true],
    [K.Bang,31,32,false],[K.OpenParen,32,33,false],
    [{tag:K.Literal,value:{kind:LitKind.Str,symbol:"Hello, world!",suffix:null}},33,48,false],
    [K.CloseParen,48,49,false],[K.Semi,49,50,false],[K.CloseBrace,51,52,true],[K.Eof,53,53,true],
  ];
  for (const [kind,lo,hi,space] of expected)
    expect(input.next_token_from_cursor()).toEqual({tok:Token.new(kind,{lo,hi}),space});
  expect(input.psess.symbol_gallery.get("main")).toEqual({lo:11,hi:15});
});

test("NFC applies only to identifiers, string content and byte offsets survive",()=>{
  const text='e\u0301 "e\u0301中👩🏽‍💻"tag';
  const input=lexer(text);
  expect(input.next_token_from_cursor().tok.kind).toEqual({tag:K.Ident,first:"é",second:IdentKind.Normal});
  const literal=input.next_token_from_cursor().tok;
  expect(literal.kind).toEqual({tag:K.Literal,value:{kind:LitKind.Str,symbol:"e\u0301中👩🏽‍💻",suffix:"tag"}});
  expect(literal.span).toEqual({lo:12,hi:8+Buffer.byteLength(text)});
  expect(input.str_from_to_end(12)).toBe(text.slice(3));
  expect(input.symbol_from_to(8,11)).toBe("e\u0301");
  expect(lexer("fn",{lo:20,hi:21}).next_token_from_cursor().tok.span).toEqual({lo:20,hi:21});
  expect(()=>lexer('"unfinished').next_token_from_cursor()).toThrow("unterminated");
  expect(()=>lexer("🙂").next_token_from_cursor()).toThrow();
});

test("only valid UTF-8 ranges produce substrings",()=>{
  const text="x👩🏽‍💻中!";
  const bytes=Buffer.from(text);
  const boundaries=new Set([0]);
  let offset=0;
  for (const c of text) boundaries.add(offset+=Buffer.byteLength(c));
  for (let i=-1;i<=bytes.length+1;i++) for (let j=0;j<=bytes.length+1;j++) {
    if (i<=j && boundaries.has(i) && boundaries.has(j)) expect(utf8(text,i,j)).toBe(bytes.toString("utf8",i,j));
    else expect(()=>utf8(text,i,j)).toThrow(RangeError);
  }
});

test("all single punctuation branches use AST discriminants",()=>{
  const symbols=";,.(){}[]@#~?:$=!<>-&|+*/^%";
  const expected=[K.Semi,K.Comma,K.Dot,K.OpenParen,K.CloseParen,K.OpenBrace,K.CloseBrace,
    K.OpenBracket,K.CloseBracket,K.At,K.Pound,K.Tilde,K.Question,K.Colon,K.Dollar,K.Eq,K.Bang,
    K.Lt,K.Gt,K.Minus,K.And,K.Or,K.Plus,K.Star,K.Slash,K.Caret,K.Percent,K.Eof];
  const input=lexer(symbols);
  for(const kind of expected) expect(input.next_token_from_cursor().tok.kind).toBe(kind);
});
