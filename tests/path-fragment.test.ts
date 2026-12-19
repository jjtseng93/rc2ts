import {expect,test} from "bun:test";
import {pathFragment} from "../src/path-fragment";
import {ParseSess} from "../src/parse-session";
import {Cursor,FrontmatterAllowed} from "../output/rustc_lexer/src/lib.partial";
import {Lexer} from "../output/rustc_parse/src/lexer/tokentrees.partial";
import {Parser,PathStyle} from "../output/rustc_parse/src/parser/path.partial";
import {Recovery} from "../output/rustc_parse/src/parser/mod.partial";
import {TokenKind as K} from "../output/rustc_ast/src/token.partial";
import {kw} from "../output/rustc_span/src/symbol.partial";
import {exp} from "../output/rustc_parse/src/parser/token_type.partial";

function parse(text:string) {
  const psess=new ParseSess();
  const lexer=new Lexer(psess,0,0,text,Cursor.new(text,FrontmatterAllowed.Yes),null);
  return Parser.new(psess,lexer.lex_token_trees(false).tts,null);
}

test("path methods follow the Rust separator, argument guards and source spans",async()=>{
  const {target,ts}=await pathFragment();
  expect(await Bun.file(target).text()).toBe(ts);
  const source=await Bun.file("compiler/rustc_parse/src/parser/path.rs").text();
  const changed=await pathFragment(source.replace("let result = self.eat(exp!(PathSep))","let result = self.eat(exp!(Colon))")
    .replace("token::OpenParen | token::LArrow","token::OpenBrace | token::LArrow")
    .replace("chain_span(path_span, self.prev_token.span); // `::`","chain_span(path_span, self.token.span);"));
  expect(changed.ts).toContain("let result = self.eat(exp.Colon)");
  expect(changed.ts).toContain("looks(K.Lt, K.Shl, K.OpenBrace, K.LArrow)");
  expect(changed.ts).toContain("chain_span(path_span, self.token.span);");
},20000);

test("lookahead traverses groups and parent levels without advancing the parser",()=>{
  const p=parse("{a::b(x)}!");
  p.bump();
  const start=p.token;
  const expected=[K.Ident,K.PathSep,K.Ident,K.OpenParen,K.Ident,K.CloseParen,K.CloseBrace,K.Bang,K.Eof,K.Eof];
  for(const [i,kind] of expected.entries()) {
    expect(p.look_ahead(i,t=>typeof t.kind==="number"?t.kind:t.kind.tag)).toBe(kind);
  }
  expect(p.token).toBe(start);
  expect(p.num_bump_calls).toBe(1);
  expect(p.token_cursor.depth()).toBe(1);
  expect(p.parse_path(PathStyle.Expr).segments.map(s=>s.ident.name)).toEqual(["a","b"]);
  expect(p.token.kind).toBe(K.OpenParen);
});

test("simple, qualified and rooted macro paths stop at ! with UTF-8 byte spans",()=>{
  for(const text of ["println","std::println","::std::println","crate::模組::印出","super::self::Self"]) {
    const p=parse("  "+text+' !("👋");');
    const path=p.parse_path(PathStyle.Expr);
    const names=text.split("::").map(s=>s||kw.PathRoot);
    expect(path.segments.map(s=>s.ident.name)).toEqual(names);
    expect(path.is_global()).toBe(text.startsWith("::"));
    if(path.is_global())expect(path.segments[0].ident.span).toEqual({lo:2,hi:2});
    expect(path.span).toEqual({lo:2,hi:2+new TextEncoder().encode(text).length});
    expect(p.psess.diagnostics).toHaveLength(0);
    expect(p.eat(exp.Bang)).toBe(true);
    const args=p.parse_delim_args();
    expect(args.tokens.len()).toBe(1);
    expect(p.token.kind).toBe(K.Semi);
  }
});

test("import groups retain their separator and unsupported generics do not masquerade as paths",()=>{
  for(const text of ["foo::{bar}","foo::*"]) {
    const p=parse(text);
    expect(p.parse_path(PathStyle.Mod).segments).toHaveLength(1);
    expect(p.token.kind).toBe(K.PathSep);
    expect(p.is_import_coupler()).toBe(true);
  }
  const p=parse("foo:::bar!");
  expect(p.parse_path(PathStyle.Expr).segments).toHaveLength(2);
  expect(p.psess.diagnostics).toHaveLength(1);
  expect(p.token.kind).toBe(K.Bang);
  const bad=parse("foo::!");
  bad.recovery=Recovery.Forbidden;
  expect(()=>bad.parse_path(PathStyle.Expr)).toThrow(SyntaxError);
  expect(()=>parse("foo::<Bar>").parse_path(PathStyle.Expr)).toThrow("generic path");
  expect(()=>parse("foo<Bar>").parse_path(PathStyle.Type)).toThrow("generic path");
  const comparison=parse("a<b");
  comparison.parse_path(PathStyle.Expr);
  expect(comparison.token.kind).toBe(K.Lt);
});
