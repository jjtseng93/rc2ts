import {expect,test} from "bun:test";
import {stmtFragment} from "../src/stmt-fragment";
import {DUMMY_NODE_ID} from "../src/ast";
import {ParseSess} from "../src/parse-compat";
import {Cursor,FrontmatterAllowed} from "../output/rustc_lexer/src/lib.partial";
import {Lexer} from "../output/rustc_parse/src/lexer/tokentrees.partial";
import {Parser} from "../output/rustc_parse/src/parser/stmt.partial";
import {exp} from "../output/rustc_parse/src/parser/token_type.partial";
import {BlockCheckMode,MacStmtStyle,Path,StmtKind} from "../output/rustc_ast/src/ast.partial";

function macro(text:string) {
  const psess=new ParseSess();
  const lexer=new Lexer(psess,0,0,text,Cursor.new(text,FrontmatterAllowed.Yes),null);
  const p=Parser.new(psess,lexer.lex_token_trees(false).tts,null);
  const name=p.token.ident()!.id;
  p.bump();
  if(!p.eat(exp.Bang)) throw SyntaxError("missing !");
  const stmt=p.parse_stmt_mac(name.span,[],Path.from_ident(name));
  if(stmt.kind.tag!=="MacCall") throw Error("macro statement");
  return {p,stmt,call:stmt.kind.data};
}

test("statement expressions and match arms are generated from the selected impl",async()=>{
  const {target,ts}=await stmtFragment();
  expect(await Bun.file(target).text()).toBe(ts);
  const source=await Bun.file("compiler/rustc_parse/src/parser/stmt.rs").text();
  const changed=await stmtFragment(source.replace("Delimiter::Brace => MacStmtStyle::Braces",
    "Delimiter::Bracket => MacStmtStyle::Braces").replace("let hi = self.prev_token.span;", "let hi = self.token.span;"));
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
