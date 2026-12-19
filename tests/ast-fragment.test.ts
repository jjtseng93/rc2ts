import {expect,test} from "bun:test";
import {astFragment} from "../src/ast-fragment";
import {DUMMY_NODE_ID,Ident} from "../src/ast";
import {ParseSess} from "../src/parse-session";
import {Cursor,FrontmatterAllowed} from "../output/rustc_lexer/src/lib.partial";
import {Lexer} from "../output/rustc_parse/src/lexer/tokentrees.partial";
import {Parser} from "../output/rustc_parse/src/parser/mod.partial";
import {exp,TokenType} from "../output/rustc_parse/src/parser/token_type.partial";
import {Delimiter} from "../output/rustc_ast/src/token.partial";
import {MacCall,Path,PathSegment} from "../output/rustc_ast/src/ast.partial";

function parse(text:string) {
  const psess=new ParseSess();
  const lexer=new Lexer(psess,0,0,text,Cursor.new(text,FrontmatterAllowed.Yes),null);
  return Parser.new(psess,lexer.lex_token_trees(false).tts,null);
}

test("AST nodes regenerate from Rust fields, initializers and patterns",async()=>{
  const {target,ts}=await astFragment();
  expect(await Bun.file(target).text()).toBe(ts);
  const source=await Bun.file("compiler/rustc_ast/src/ast.rs").text();
  const changed=await astFragment(source.replace("delim: Delimiter::Brace, ..","delim: Delimiter::Bracket, ..")
    .replace("self.segments.len() == 1","self.segments.len() == 2")
    .replace("pub has_const_keyword: bool","pub had_const_keyword: bool"));
  expect(changed.ts).toContain("self.delim !== Delimiter.Bracket");
  expect(changed.ts).toContain("self.segments.length === 2");
  expect(changed.ts).toContain("had_const_keyword: bool");
},20000);

test("path constructors preserve the identifier, root symbol and dummy IDs",()=>{
  const span={lo:2,hi:8};
  const name=Ident.new("測試",span);
  const path=Path.from_ident(name);
  expect(path.as_single_argless_ident()).toEqual(name);
  expect(path.segments[0].id).toBe(DUMMY_NODE_ID);
  expect(path.is_global()).toBe(false);
  path.segments.unshift(PathSegment.path_root(span));
  expect(path.is_global()).toBe(true);
  expect(path.as_single_argless_ident()).toBeNull();
  expect(new Path(span,[]).is_global()).toBe(false);
});

test("parse_delim_args preserves nested groups, byte spans and semicolon rules",()=>{
  for(const [open,close,delim] of [["(",")",Delimiter.Parenthesis],["[","]",Delimiter.Bracket],["{","}",Delimiter.Brace]] as const) {
    const prefix="  測試!",invocation=prefix+open+'["中👩🏽‍💻"]'+close;
    const p=parse(invocation+";");
    const id=p.token.ident()!.id;
    p.bump();
    expect(p.eat(exp.Bang)).toBe(true);
    const call=new MacCall(Path.from_ident(id),p.parse_delim_args());
    expect(call.span()).toEqual({lo:2,hi:new TextEncoder().encode(invocation).length});
    expect(call.args.dspan.open.lo).toBe(new TextEncoder().encode(prefix).length);
    expect(call.args.delim).toBe(delim);
    expect(call.args.need_semicolon()).toBe(delim!==Delimiter.Brace);
    expect(call.args.tokens.len()).toBe(1);
    expect(p.check(exp.Semi)).toBe(true);
    expect(p.approx_token_stream_pos()).toBe(4);
  }
  expect(parse("()").parse_delim_args().tokens.is_empty()).toBe(true);
});

test("absent delimiter records expected tokens without consuming input",()=>{
  const p=parse(";");
  expect(p.parse_delim_args_inner()).toBeNull();
  for(const t of [TokenType.OpenParen,TokenType.OpenBracket,TokenType.OpenBrace])
    expect(p.expected_token_types.contains(t)).toBe(true);
  p.clear_expected_token_types();
  expect(p.expected_token_types.is_empty()).toBe(true);
  expect(()=>p.parse_delim_args()).toThrow(SyntaxError);
  expect(p.approx_token_stream_pos()).toBe(0);
  expect(p.eat(exp.Semi)).toBe(true);
});
