import {expect,test} from "bun:test";
import {ForceCollect} from "../output/rustc_parse/src/parser/mod.partial";
import {AttemptLocalParseRecovery} from "../output/rustc_parse/src/parser/diagnostics.partial";
import {diagnosticsFragment,stmtFragment} from "../src/stmt-fragment";
import {DUMMY_NODE_ID} from "../src/ast";
import {ParseSess} from "../src/parse-compat";
import {Cursor,FrontmatterAllowed} from "../output/rustc_lexer/src/lib.partial";
import {Lexer} from "../output/rustc_parse/src/lexer/tokentrees.partial";
import {Parser} from "../output/rustc_parse/src/parser/stmt.partial";
import {exp} from "../output/rustc_parse/src/parser/token_type.partial";
import {BlockCheckMode,MacStmtStyle,Path,StmtKind} from "../output/rustc_ast/src/ast.partial";

function parse(text:string) {
  const psess=new ParseSess();
  const lexer=new Lexer(psess,0,0,text,Cursor.new(text,FrontmatterAllowed.Yes),null);
  return Parser.new(psess,lexer.lex_token_trees(false).tts,null);
}
function macro(text:string) {
  const p=parse(text);
  const name=p.token.ident()!.id;
  p.bump();
  if(!p.eat(exp.Bang)) throw SyntaxError("missing !");
  const stmt=p.parse_stmt_mac(name.span,[],Path.from_ident(name));
  if(stmt.kind.tag!=="MacCall") throw Error("macro statement");
  return {p,stmt,call:stmt.kind.data};
}

test("statement expressions and match arms are generated from the selected impl",async()=>{
  const diagnostic=await diagnosticsFragment();
  expect(await Bun.file(diagnostic.target).text()).toBe(diagnostic.ts);
  const {target,ts}=await stmtFragment();
  expect(await Bun.file(target).text()).toBe(ts);
  const source=await Bun.file("compiler/rustc_parse/src/parser/stmt.rs").text();
  const changed=await stmtFragment(source.replace("Delimiter::Brace => MacStmtStyle::Braces",
    "Delimiter::Bracket => MacStmtStyle::Braces").replace("let hi = self.prev_token.span;", "let hi = self.token.span;")
    .replace("if this.eat(exp!(Bang))", "if this.eat(exp!(Question))")
    .replace("while !self.eat(exp!(CloseBrace))","while !self.eat(exp!(CloseParen))"));
  expect(changed.ts).toContain("if (self.eat(exp.Question))");
  expect(changed.ts).toContain("while (!self.eat(exp.CloseParen))");
  expect(changed.ts).toContain("args.delim === Delimiter.Bracket");
  expect(changed.ts).toContain("let hi = self.token.span;");
},20000);

test("a macro statement excludes the semicolon until the caller consumes it",()=>{
  const text='測試!(["👩🏽‍💻"]);';
  const {p,stmt,call}=macro(text);
  expect(stmt.id).toBe(DUMMY_NODE_ID);
  expect(stmt.span).toEqual({lo:0,hi:new TextEncoder().encode(text).length-1});
  expect(call.mac.span()).toEqual(stmt.span);
  expect(call.mac.path.as_single_argless_ident()?.name).toBe("測試");
  expect(call.attrs).toEqual([]);
  expect(call.tokens).toBeNull();
  expect(call.style).toBe(MacStmtStyle.NoBraces);
  expect(stmt.has_trailing_semicolon()).toBe(false);
  expect(p.eat(exp.Semi)).toBe(true);
  expect(stmt.add_trailing_semicolon().has_trailing_semicolon()).toBe(true);
  expect(call.style).toBe(MacStmtStyle.Semicolon);
  const block=p.mk_block([stmt],BlockCheckMode.Default,stmt.span);
  expect(block.id).toBe(DUMMY_NODE_ID);
  expect(block.stmts[0]).toBe(stmt);
  expect(block.rules.tag).toBe("Default");
  const empty=p.mk_stmt(stmt.span,StmtKind.Empty);
  expect(empty.add_trailing_semicolon().has_trailing_semicolon()).toBe(false);
});

test("braced macros may precede another statement and expression continuations fail closed",()=>{
  const {p,call}=macro("m!{} other!();");
  expect(call.style).toBe(MacStmtStyle.Braces);
  expect(p.token.is_ident_named("other")).toBe(true);
  expect(macro("m![]").call.style).toBe(MacStmtStyle.NoBraces);
  for(const text of ["m!{}.x","m!{}?","m!() + x","m![] more"]) expect(()=>macro(text)).toThrow(SyntaxError);
});

test("block parsing consumes the braces and extends only the statement span over a semicolon",async()=>{
  const text=await Bun.file("tests/fixtures/hello.rs").text();
  const p=parse(text);
  expect(p.eat_keyword(exp.Fn)).toBe(true);
  expect(p.parse_ident().name).toBe("main");
  expect(p.eat(exp.OpenParen) && p.eat(exp.CloseParen)).toBe(true);
  const block=p.parse_block();
  expect(block.span).toEqual({lo:10,hi:44});
  expect(block.stmts).toHaveLength(1);
  const stmt=block.stmts[0];
  expect(stmt.span).toEqual({lo:16,hi:42});
  expect(stmt.has_trailing_semicolon()).toBe(true);
  if(stmt.kind.tag!=="MacCall")throw Error("macro");
  expect(stmt.kind.data.mac.span()).toEqual({lo:16,hi:41});
  expect(stmt.kind.data.mac.path.as_single_argless_ident()?.name).toBe("println");
  expect(p.check(exp.Eof)).toBe(true);
  expect(p.psess.diagnostics).toHaveLength(0);
});

test("mixed macro and empty statements preserve order and stop at the end of the block",()=>{
  const text='{; crate::模組::印出!("中👩🏽‍💻"); ; a!{} b![()];;}';
  const p=parse(text+" {}");
  const {attrs,block}=p.parse_inner_attrs_and_block(null);
  expect(attrs).toEqual([]);
  expect(block.span.hi).toBe(new TextEncoder().encode(text).length);
  expect(block.stmts.map(s=>s.kind.tag)).toEqual(["Empty","MacCall","Empty","MacCall","MacCall","Empty"]);
  expect(block.stmts.map(s=>s.has_trailing_semicolon())).toEqual([false,true,false,false,true,false]);
  const first=block.stmts[1];
  if(first.kind.tag!=="MacCall")throw Error("macro");
  expect(first.kind.data.mac.path.segments.map(s=>s.ident.name)).toEqual(["crate","模組","印出"]);
  expect(first.span.hi).toBe(first.kind.data.mac.span().hi+1);
  expect(p.parse_block().stmts).toEqual([]);
  expect(p.check(exp.Eof)).toBe(true);
});

test("the partial parser leaves semicolons for parse_full_stmt and rejects unimplemented input",()=>{
  const p=parse("a!();b!();");
  expect(p.parse_stmt_without_recovery(false,ForceCollect.No,false).has_trailing_semicolon()).toBe(false);
  expect(p.eat(exp.Semi)).toBe(true);
  expect(p.parse_full_stmt(AttemptLocalParseRecovery.No).has_trailing_semicolon()).toBe(true);
  expect(p.check(exp.Eof)).toBe(true);
  expect(()=>parse("m!();").parse_stmt_without_recovery(true,ForceCollect.Yes,false)).toThrow();
  for(const text of ["m!();","{m() n();}","{m!();let x}","{m!()}","{x!{}?;}","{#[cfg(x)]m!();}"])
    expect(()=>parse(text).parse_block()).toThrow();
});
