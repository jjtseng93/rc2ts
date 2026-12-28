import {functionItem} from "../src/ast";
import {expect,test} from "bun:test";
import {itemFragment} from "../src/item-fragment";
import {Parser} from "../output/rustc_parse/src/parser/item.partial";
import {AllowConstBlockItems,ForceCollect} from "../output/rustc_parse/src/parser/mod.partial";
import {Lexer} from "../output/rustc_parse/src/lexer/tokentrees.partial";
import {Cursor,FrontmatterAllowed} from "../output/rustc_lexer/src/lib.partial";
import {ParseSess} from "../src/parse-compat";
import {Defaultness,VisibilityKind} from "../output/rustc_ast/src/ast.partial";
import {DUMMY_NODE_ID} from "../src/ast";
import {exp} from "../output/rustc_parse/src/parser/token_type.partial";

function parser(text:string) {
  const psess=new ParseSess();
  const lexer=new Lexer(psess,0,0,text,Cursor.new(text,FrontmatterAllowed.Yes),null);
  return Parser.new(psess,lexer.lex_token_trees(false).tts,null);
}

test("crate flags and item parsing mode are translated from both upstream impl blocks",async()=>{
  const {ts,target}=await itemFragment();
  expect(await Bun.file(target).text()).toBe(ts);
  const source=await Bun.file("compiler/rustc_parse/src/parser/item.rs").text();
  const changed=await itemFragment(source.replace("is_placeholder: false","is_placeholder: true")
    .replace("context: FnContext::Free","context: FnContext::Trait"));
  expect(changed.ts).toContain("is_placeholder: true");
  expect(changed.ts).toContain("context: FnContext.Trait");
},30000);

test("parse_crate_mod consumes the file and retains the macro AST",async()=>{
  const p=parser(await Bun.file("tests/fixtures/hello.rs").text());
  const krate=p.parse_crate_mod();
  expect(p.check(exp.Eof)).toBe(true);
  expect(p.approx_token_stream_pos()).toBe(12);
  expect(krate.id).toBe(DUMMY_NODE_ID);
  expect(krate.attrs).toEqual([]);
  expect(krate.is_placeholder).toBe(false);
  expect(krate.spans.inner_span).toEqual({lo:0,hi:44});
  expect(krate.items).toHaveLength(1);
  const item=krate.items[0];
  expect(item.id).toBe(DUMMY_NODE_ID);
  expect(item.tokens).toBeNull();
  expect(item.vis.kind).toBe(VisibilityKind.Inherited);
  expect(item.kind.tag).toBe("Fn");
  const fn=functionItem(item.kind);
  expect(fn.defaultness).toBe(Defaultness.Implicit);
  expect(fn.ident.name).toBe("main");
  expect(fn.sig.span).toEqual({lo:0,hi:9});
  const kind=fn.body?.stmts[0].kind;
  if(kind?.tag!=="MacCall")throw Error("missing macro");
  expect(kind.data.mac.path.segments[0].ident.name).toBe("println");
  expect(kind.data.mac.span()).toEqual({lo:16,hi:41});
});

test("an empty crate, multiple free functions and prototypes preserve item boundaries",()=>{
  expect(parser("").parse_crate_mod().items).toEqual([]);
  const krate=parser("  pub fn 名字() {} fn main() {}").parse_crate_mod();
  expect(krate.spans).toEqual({inner_span:{lo:2,hi:33},inject_use_span:{lo:2,hi:2}});
  expect(krate.items.map(i=>functionItem(i.kind).ident.name)).toEqual(["名字","main"]);
  expect(krate.items.map(i=>i.span)).toEqual([{lo:2,hi:20},{lo:21,hi:33}]);
  expect(krate.items[0].vis).toEqual({kind:VisibilityKind.Public,span:{lo:2,hi:5}});
  expect(functionItem(krate.items[0].kind).sig.span).toEqual({lo:2,hi:17});
  expect(functionItem(parser("fn f();").parse_crate_mod().items[0].kind).body).toBeNull();
});

test("unexpected items and unsupported collection never yield a truncated crate",()=>{
  for(const text of ["pub","fn main() {} x","fn a() {};","fn f() {} pub","pub(crate) fn f() {}",
    "fn f() {} use a;","#[test] fn f() {}","struct T;","default fn f() {}","final fn f() {}"])
    expect(()=>parser(text).parse_crate_mod()).toThrow(SyntaxError);
  expect(()=>parser("fn f() {}").parse_item(ForceCollect.Yes,AllowConstBlockItems.Yes)).toThrow(SyntaxError);
});
