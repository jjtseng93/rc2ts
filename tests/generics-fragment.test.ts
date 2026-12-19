import {test,expect} from "bun:test";
import {genericsFragment} from "../src/generics-fragment";
import {Parser} from "../output/rustc_parse/src/parser/generics.partial";
import {Lexer} from "../output/rustc_parse/src/lexer/tokentrees.partial";
import {Cursor,FrontmatterAllowed} from "../output/rustc_lexer/src/lib.partial";
import {ParseSess} from "../src/parse-session";
import {exp} from "../output/rustc_parse/src/parser/token_type.partial";

function parse(text:string) {
  const psess=new ParseSess();
  const lexer=new Lexer(psess,0,0,text,Cursor.new(text,FrontmatterAllowed.Yes),null);
  const p=Parser.new(psess,lexer.lex_token_trees(false).tts,null);
  p.parse_ident();
  return p;
}

test("generic and where clause initializers follow upstream AST fields",async()=>{
  const {target,ts}=await genericsFragment();
  expect(await Bun.file(target).text()).toBe(ts);
  const source=await Bun.file("compiler/rustc_parse/src/parser/generics.rs").text();
  const changed=await genericsFragment(source.replaceAll("has_where_token: false","has_where_token: true"));
  expect(changed.ts).toContain("has_where_token: true");
  expect(changed.ts).not.toContain("has_where_token: false");
},20000);

test("absent generics and where clauses are anchored after the name and parameters",()=>{
  const p=parse("名字  ()  {}");
  const generics=p.parse_generics();
  expect(generics.params).toEqual([]);
  expect(generics.span).toEqual({lo:6,hi:6});
  expect(generics.where_clause.span).toEqual(generics.span);
  expect(p.check(exp.OpenParen)).toBe(true);
  p.parse_paren_comma_seq(()=>p.parse_ident());
  expect(p.parse_contract()).toBeNull();
  const clause=p.parse_where_clause();
  expect(clause).toEqual({has_where_token:false,predicates:[],span:{lo:10,hi:10}});
  expect(p.check(exp.OpenBrace)).toBe(true);
  expect(p.parse_block().span).toEqual({lo:12,hi:14});
});

test("unsupported clauses cannot masquerade as an empty declaration",()=>{
  for(const text of ["a<T>","a::<T>"])expect(()=>parse(text).parse_generics()).toThrow(SyntaxError);
  for(const text of ["a contract_requires {}","a contract_ensures {}"])
    expect(()=>parse(text).parse_contract()).toThrow(SyntaxError);
  expect(()=>parse("a where T: Send").parse_where_clause()).toThrow(SyntaxError);
});
