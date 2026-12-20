import {Case,eq_ignore_ascii_case} from "../src/parse-compat";
import {Edition} from "../output/rustc_span/src/edition.partial";
import {Const,Safety,CoroutineKind,Extern} from "../output/rustc_ast/src/ast.partial";
import {expect,test} from "bun:test";
import {parserFragment} from "../src/parser-fragment";
import {Lexer} from "../output/rustc_parse/src/lexer/tokentrees.partial";
import {Cursor,FrontmatterAllowed} from "../output/rustc_lexer/src/lib.partial";
import {ParseSess} from "../src/parse-compat";
import {TokenKind as K,Token,IdentKind,LitKind,Lit} from "../output/rustc_ast/src/token.partial";
import {Spacing,TokenStream,TokenTree} from "../output/rustc_ast/src/tokenstream.partial";
import {Parser,Recovery,Capturing,Trailing} from "../output/rustc_parse/src/parser/mod.partial";
import {exp,TokenType as T} from "../output/rustc_parse/src/parser/token_type.partial";
import {Pair,Quad,Vec} from "../src/stream";

function parse(text:string) {
  const psess=new ParseSess();
  const lexer=new Lexer(psess,0,0,text,Cursor.new(text,FrontmatterAllowed.Yes),null);
  return Parser.new(psess,lexer.lex_token_trees(false).tts,null);
}

test("selected Parser fields and expressions regenerate from upstream",async()=>{
  const {target,ts}=await parserFragment();
  expect(await Bun.file(target).text()).toBe(ts);
  const source=await Bun.file("compiler/rustc_parse/src/parser/mod.rs").text();
  const changed=await parserFragment(source.replace("parser.num_bump_calls = 0","parser.num_bump_calls = 3")
    .replace("self.num_bump_calls += 1","self.num_bump_calls += 2")
    .replace("in_fn_body: bool = false","in_fn_body: bool = true"));
  expect(changed.ts).toContain("parser.num_bump_calls = 3");
  expect(changed.ts).toContain("self.num_bump_calls += 2");
  expect(changed.ts).toContain("in_fn_body: boolean = true");
},20000);

test("parser tracks failed expectations until a successful bump",async()=>{
  const p=parse(await Bun.file("tests/fixtures/hello.rs").text());
  expect(p.num_bump_calls).toBe(0);
  expect(p.prev_token.kind).toBe(K.Question);
  expect(p.token.is_keyword("fn")).toBe(true);
  expect(p.may_recover()).toBe(true);
  p.recovery=Recovery.Forbidden;
  expect(p.may_recover()).toBe(false);
  expect(p.check_keyword(exp.Let)).toBe(false);
  expect(p.eat(exp.OpenParen)).toBe(false);
  expect(p.eat_noexpect(K.Eq)).toBe(false);
  expect(p.expected_token_types.contains(T.Eq)).toBe(false);
  expect(p.expected_token_types.contains(T.OpenParen)).toBe(true);
  expect(p.expected_token_types.contains(T.KwLet)).toBe(true);
  expect(p.eat_keyword(exp.Fn)).toBe(true);
  expect(p.expected_token_types.is_empty()).toBe(true);
  expect(p.prev_token.span).toEqual({lo:0,hi:2});
  expect(p.token.is_ident_named("main")).toBe(true);
  expect(p.token_spacing).toBe(Spacing.JointHidden);
  p.bump();
  expect(p.check_ident()).toBe(false);
  expect(p.expected_token_types.contains(T.Ident)).toBe(true);
  for(const expected of [exp.OpenParen,exp.CloseParen,exp.OpenBrace]) expect(p.eat(expected)).toBe(true);
  expect(p.check_ident()).toBe(true);
  expect(p.token.is_ident_named("println")).toBe(true);
  p.bump();
  expect(p.eat(exp.Bang)).toBe(true);
  expect(p.eat(exp.OpenParen)).toBe(true);
  expect(p.check_noexpect({tag:K.Literal,value:Lit.new(LitKind.Str,"Hello, world!",null)})).toBe(true);
  p.bump();
  for(const expected of [exp.CloseParen,exp.Semi,exp.CloseBrace]) expect(p.eat(expected)).toBe(true);
  expect(p.check(exp.Eof)).toBe(true);
  expect(p.num_bump_calls).toBe(12);
  expect(p.token.span).toEqual({lo:43,hi:44});
});

test("dummy span fallback preserves the source stream and split-token accounting",()=>{
  const v=Vec.new<TokenTree>();
  v.push(TokenTree.token_joint(K.Bang,{lo:5,hi:6}));
  const dummy=Token.dummy();
  v.push(TokenTree.Token(dummy,Spacing.Alone));
  const p=Parser.new(new ParseSess(),TokenStream.new(v),"test");
  p.break_last_token=1;
  p.bump();
  expect(p.token.span).toEqual({lo:5,hi:6});
  expect(dummy.span).toEqual({lo:0,hi:0});
  expect(p.break_last_token).toBe(0);
  p.bump_with(new Pair(Token.new({tag:K.Ident,first:"fn",second:IdentKind.ForcedKeyword},dummy.span),Spacing.Joint));
  expect(p.num_bump_calls).toBe(1);
  expect(p.eat_forced_keyword_noexpect("fn")).toBe(true);
  expect(p.check(exp.Eof)).toBe(true);
});

test("Unicode names compare by token value and empty streams start at EOF",()=>{
  const empty=parse("");
  expect(empty.check(exp.Eof)).toBe(true);
  expect(empty.num_bump_calls).toBe(0);
  const p=parse("fn 名字(){}");
  expect(p.eat_keyword_noexpect("fn")).toBe(true);
  expect(p.token.span).toEqual({lo:3,hi:9});
  expect(p.check_noexpect({tag:K.Ident,first:"名字",second:IdentKind.Raw})).toBe(false);
  expect(p.eat_noexpect({tag:K.Ident,first:"名字",second:IdentKind.Normal})).toBe(true);
});

test("parse_token_tree skips or walks nested groups and leaves the semicolon",()=>{
  for(const mode of [Capturing.No,Capturing.Yes]) {
    const p=parse('(["中👩🏽‍💻"]);');
    p.capture_state.capturing=mode;
    const enclosing=p.clone_enclosing_delim();
    const args=p.parse_token_tree();
    expect(args).toEqual(enclosing);
    if(!(args instanceof Quad)) throw Error("args");
    const nested=args.fourth.get(0);
    if(!(nested instanceof Quad)) throw Error("nested");
    const literal=nested.fourth.get(0);
    if(!(literal instanceof Pair)) throw Error("literal");
    expect(literal.first.kind).toEqual({tag:K.Literal,value:Lit.new(LitKind.Str,"中👩🏽‍💻",null)});
    expect(p.num_bump_calls).toBe(mode===Capturing.No?2:5);
    expect(p.check(exp.Semi)).toBe(true);
    expect(p.parse_tokens().len()).toBe(1);
    expect(p.parse_tokens().is_empty()).toBe(true);
    expect(()=>p.parse_token_tree()).toThrow();
  }
});

test("parse_tokens stops before the enclosing delimiter and preserves spacing",()=>{
  const p=parse("{a!();}");
  expect(p.eat(exp.OpenBrace)).toBe(true);
  const stream=p.parse_tokens();
  expect(stream.len()).toBe(4);
  const first=stream.get(0);
  if(!(first instanceof Pair)) throw Error("identifier");
  expect(first.first.is_ident_named("a")).toBe(true);
  expect(first.second).toBe(Spacing.Joint);
  expect(stream.get(2)).toBeInstanceOf(Quad);
  expect(p.check(exp.CloseBrace)).toBe(true);
  expect(()=>p.parse_token_tree()).toThrow();
  expect(p.eat(exp.CloseBrace)).toBe(true);
  expect(()=>p.clone_enclosing_delim()).toThrow();
});

test("comma sequences consume both delimiters and preserve trailing separators",()=>{
  for(const [text,names,trailing] of [
    ["()",[],Trailing.No],
    ["(one)",["one"],Trailing.No],
    ["(one,名字)",["one","名字"],Trailing.No],
    ["(one,名字,)",["one","名字"],Trailing.Yes],
  ] as const) {
    const p=parse(text+";");
    const [values,actual]=p.parse_paren_comma_seq(parser=>parser.parse_ident().name);
    expect(values).toEqual([...names]);
    expect(actual).toBe(trailing);
    expect(p.token.kind).toBe(K.Semi);
  }
});

test("missing separator or opening delimiter is rejected without recovery",()=>{
  for(const text of ["(one two)","[one]"]) {
    const p=parse(text);
    expect(()=>p.parse_paren_comma_seq(parser=>parser.parse_ident())).toThrow(SyntaxError);
  }
});

test("eat_lt splits glued tokens in place without advancing the cursor",()=>{
  const p=parse("名字<<=x");
  p.parse_ident();
  expect(p.eat_lt()).toBe(true);
  expect(p.prev_token.span).toEqual({lo:6,hi:7});
  expect(p.token.span).toEqual({lo:7,hi:9});
  expect(p.token.kind).toBe(K.Le);
  expect(p.eat_lt()).toBe(true);
  expect(p.unmatched_angle_bracket_count).toBe(2);
  expect(p.token.kind).toBe(K.Eq);
  expect(p.token.span).toEqual({lo:8,hi:9});
  expect(p.break_last_token).toBe(2);
  expect(p.eat_lt()).toBe(false);
  expect(p.expected_token_types.contains(T.Lt)).toBe(true);
  p.bump();
  expect(p.break_last_token).toBe(0);
  expect(p.parse_ident().name).toBe("x");
});

test("function qualifiers preserve order and leave const closures untouched",()=>{
  const p=parse("const unsafe fn f()");
  expect(p.parse_constness(Case.Sensitive)).toEqual(Const.Yes({lo:0,hi:5}));
  expect(p.parse_coroutine_marker(Case.Sensitive)).toBeNull();
  expect(p.parse_safety(Case.Sensitive)).toEqual(Safety.Unsafe({lo:6,hi:12}));
  expect(p.parse_extern(Case.Sensitive)).toBe(Extern.None);
  expect(p.eat_keyword_case(exp.Fn,Case.Sensitive)).toBe(true);
  for(const tail of ["{}", "move ||", "static ||", "use ||", "|x|", "||"]) {
    const q=parse("const "+tail);
    expect(q.parse_constness(Case.Sensitive)).toBe(Const.No);
    expect(q.approx_token_stream_pos()).toBe(0);
  }
  expect(()=>parse("extern fn f()").parse_extern(Case.Sensitive)).toThrow(SyntaxError);
});

test("case insensitive recovery checks ASCII keywords without consuming raw identifiers",()=>{
  const p=parse("FN f()");
  expect(p.check_keyword_case(exp.Fn,Case.Sensitive)).toBe(false);
  expect(p.check_keyword_case(exp.Fn,Case.Insensitive)).toBe(true);
  expect(p.psess.diagnostics).toHaveLength(0);
  expect(p.eat_keyword_case(exp.Fn,Case.Insensitive)).toBe(true);
  expect(p.psess.diagnostics).toHaveLength(1);
  expect(p.parse_ident().name).toBe("f");
  expect(eq_ignore_ascii_case("K","k")).toBe(false);
  // Raw identifiers are not yet emitted by the partial lexer.
  const raw=parse("");
  raw.token=Token.new({tag:K.Ident,first:"FN",second:IdentKind.Raw},{lo:0,hi:4});
  expect(raw.eat_keyword_case(exp.Fn,Case.Insensitive)).toBe(false);
});

test("coroutine marker checks the token edition",()=>{
  const p=parse("gen fn f()");
  expect(p.parse_coroutine_marker(Case.Sensitive)).toBeNull();
  p.token.span.edition=Edition.Edition2024;
  expect(p.parse_coroutine_marker(Case.Sensitive)?.kind).toBe(CoroutineKind.Gen);
  expect(p.token.is_keyword("fn")).toBe(true);
  expect(parse("async fn").parse_coroutine_marker(Case.Sensitive)?.kind).toBe(CoroutineKind.Async);
});
