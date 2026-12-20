import {expect,test} from "bun:test";
import { parseFragment,parseSource } from "../src/parse-fragment";
import { renderCursor } from "../src/cursor-methods";
import { rustTokens } from "../src/rust";
import {ParseSess,Triple,token_eq,utf8,Utf8,type Span} from "../src/parse-compat";
import { Lexer } from "../output/rustc_parse/src/lexer/mod.partial";
import { Cursor,FrontmatterAllowed } from "../output/rustc_lexer/src/lib.partial";
import { TokenKind as K,Token,IdentKind,LitKind,CommentKind,type TokenKindValue } from "../output/rustc_ast/src/token.partial";
import { AttrStyle } from "../output/rustc_ast/src/ast.partial";

function lexer(text:string,override:Span|null=null) {
  return new Lexer(new ParseSess(),8,8,text,Cursor.new(text,FrontmatterAllowed.Yes),override);
}

test("regenerate the parser lexer and follow modified upstream arms and prefix lengths",async()=>{
  const {target,ts}=await parseFragment();
  expect(await Bun.file(target).text()).toBe(ts);
  const text=await Bun.file(import.meta.dir+"/../compiler/rustc_parse/src/lexer/mod.rs").text();
  const edited=text.replace("TokenKind::Semi => token::Semi","TokenKind::Semi => token::Comma")
    .replace("content_start = start + BytePos(3)","content_start = start + BytePos(4)")
    .replace("token::Str, Mode::Str, start, end, 1, 1","token::Str, Mode::Str, start, end, 2, 1");
  const changed=renderCursor(parseSource(rustTokens(edited)),{
    ast:"ast",astTypes:"astTypes",lexer:"lexer",compat:"compat",variant:path=>["Str","Err"].includes(path.at(-1)!)?"LitKind":"TokenKind",
  });
  expect(changed).toContain("rustc_lexer.TokenKind.Semi, token.Comma,");
  expect(changed).toContain("self.cook_quoted(LitKind.Str, Mode.Str, start, end, 2, 1)");
  expect(changed).toContain("content_start = start + BytePos(4)");
});

test("ordinary comments are whitespace while doc tokens keep exact UTF-8 text and spans",()=>{
  const text=" 中文👩🏽‍💻🇹🇼e\u0301 /* nested */ ";
  for(const [open,close,kind,style] of [
    ["///","",CommentKind.Line,AttrStyle.Outer],["//!","",CommentKind.Line,AttrStyle.Inner],
    ["/**","*/",CommentKind.Block,AttrStyle.Outer],["/*!","*/",CommentKind.Block,AttrStyle.Inner],
  ] as const){
    const before="/*"+text+"*/////"+text+"\n",doc=open+text+close;
    const lo=8+Buffer.byteLength(before),hi=lo+Buffer.byteLength(doc);
    const input=lexer(before+doc+(close?"":"\n")+"+");
    const {tok,space}=input.next_token_from_cursor();
    expect(space).toBeTrue();
    expect(tok.span).toEqual({lo,hi});
    expect(tok.kind).toEqual(new Triple(K.DocComment,kind,style,text));
    expect(token_eq(tok.kind,new Triple(K.DocComment,kind,style,text))).toBeTrue();
    expect(token_eq(tok.kind,new Triple(K.DocComment,kind,style,text.normalize()))).toBeFalse();
    expect(input.next_token_from_cursor()).toEqual({tok:Token.new(K.Plus,{lo:hi+(close?0:1),hi:hi+(close?1:2)}),space:!close});
  }
  expect(lexer("/**/ /***/ // 文末🦀").next_token_from_cursor()).toMatchObject({tok:{kind:K.Eof},space:true});
});

test("comment diagnostics point to the byte of the opening slash or bare CR",()=>{
  const prefix="// 臺灣🧑‍🚀\n";
  for(const open of ["/*","/**","/*!"]){
    const message="E0758: unterminated block "+(open==="/*"?"":"doc-")+"comment at byte ";
    expect(()=>lexer(prefix+open+" 👨‍👩‍👧 /* nested */").next_token_from_cursor()).toThrow(message+(8+Buffer.byteLength(prefix)));
  }
  for(const open of ["///","//!","/**","/*!"]){
    const start=prefix+open+"字👩🏽‍💻e\u0301";
    expect(()=>lexer(start+"\r here */").next_token_from_cursor()).toThrow("at byte "+(8+Buffer.byteLength(start)));
  }
});

test("rustc_parse consumes all non-whitespace tokens and their absolute byte spans",async()=>{
  const text=await Bun.file(import.meta.dir+"/../tests/fixtures/hello.rs").text();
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
  const slices=new Utf8(text);
  const bytes=Buffer.from(text);
  const boundaries=new Set([0]);
  let offset=0;
  for (const c of text) boundaries.add(offset+=Buffer.byteLength(c));
  for (let i=-1;i<=bytes.length+1;i++) for (let j=0;j<=bytes.length+1;j++) {
    if (i<=j && boundaries.has(i) && boundaries.has(j)) {
      expect(utf8(text,i,j)).toBe(bytes.toString("utf8",i,j));
      expect(slices.slice(i,j)).toBe(bytes.toString("utf8",i,j));
    } else {
      expect(()=>utf8(text,i,j)).toThrow(RangeError);
      expect(()=>slices.slice(i,j)).toThrow(RangeError);
    }
  }
  for(const start of [...boundaries].reverse())expect(slices.slice(start)).toBe(bytes.toString("utf8",start));
  for(const offset of [NaN,Infinity,0.5])expect(()=>slices.slice(offset)).toThrow(RangeError);
  expect(new Utf8("abcd").slice(1,3)).toBe("bc");
  expect(new Utf8("").slice(0)).toBe("");
});

test("all single punctuation branches use AST discriminants",()=>{
  const symbols=";,.(){}[]@#~?:$=!<>-&|+*/^%";
  const expected=[K.Semi,K.Comma,K.Dot,K.OpenParen,K.CloseParen,K.OpenBrace,K.CloseBrace,
    K.OpenBracket,K.CloseBracket,K.At,K.Pound,K.Tilde,K.Question,K.Colon,K.Dollar,K.Eq,K.Bang,
    K.Lt,K.Gt,K.Minus,K.And,K.Or,K.Plus,K.Star,K.Slash,K.Caret,K.Percent,K.Eof];
  const input=lexer(symbols);
  for(const kind of expected) expect(input.next_token_from_cursor().tok.kind).toBe(kind);
});

test("Rust number tokens preserve base, suffix, exponent and UTF-8 boundaries",()=>{
  for(const [text,symbol,suffix,kind] of [
    ["0","0",null,LitKind.Integer],["0xff_u8","0xff_","u8",LitKind.Integer],
    ["0b10_01u64","0b10_01","u64",LitKind.Integer],["0o7i16","0o7","i16",LitKind.Integer],
    ["1f32","1","f32",LitKind.Integer],["2.0e-3f64","2.0e-3","f64",LitKind.Float],
    ["1E+3","1E+3",null,LitKind.Float],["0.","0.",null,LitKind.Float],
  ] as const) {
    const before="/*👩🏽‍💻*/",p=lexer(before+text+";");
    const {tok}=p.next_token_from_cursor();
    const lo=8+Buffer.byteLength(before);
    expect(tok.kind).toEqual({tag:K.Literal,value:{kind,symbol,suffix}});
    expect(tok.span).toEqual({lo,hi:lo+text.length});
    expect(p.next_token_from_cursor().tok.kind).toBe(K.Semi);
  }
  for(const text of ["0..2","0.變數","0.f32"]){
    const p=lexer(text);
    expect(p.next_token_from_cursor().tok.span).toEqual({lo:8,hi:9});
    expect(p.next_token_from_cursor().tok.kind).toBe(K.Dot);
  }
});

test("malformed digits and exponents point at bytes after Unicode trivia",()=>{
  const prefix="/*臺灣🇹🇼*/",start=8+Buffer.byteLength(prefix);
  for(const [text,offset,message] of [
    ["0x",0,"E0768"],["0b_102",5,"invalid digit"],["0o88",2,"invalid digit"],
    ["1e-",0,"exponent"],["0x1.2",0,"hexadecimal float"],
  ] as const){
    expect(()=>lexer(prefix+text).next_token_from_cursor()).toThrow(new RegExp(message+".*byte "+(start+offset)));
  }
});
