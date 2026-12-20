import { expect, test } from "bun:test";
import { functionFragment } from "../src/fragment";
import { lexerFragment } from "../src/lexer-fragment";
import { FrontmatterAllowed, TokenKind, LiteralKind, tokenize } from "../output/rustc_lexer/src/lib.partial";

test("fragment selection follows named definitions and retains method signatures", () => {
  const source = `#[inline]
pub fn skip() { let x = r#"}"#; }
impl T {
  fn pending(&self, f: fn(bool) -> u8) -> u8 { f(true) }
  fn kept(&self) { /* fn pending() {} */ self.pending(f); }
}`;
  const fragment = functionFragment(source, ["skip"], ["pending"]);
  expect(fragment).toContain("fn pending(&self, f: fn(bool) -> u8) -> u8 ;");
  expect(fragment).toContain("self.pending(f);");
  expect(fragment).not.toContain("inline");
  expect(fragment).not.toContain("skip");
  expect(() => functionFragment(source, ["missing"], [])).toThrow("找不到");
  expect(() => functionFragment(source + source, [], ["pending"])).toThrow("不唯一");
});

test("the checked-in partial lexer regenerates from compiler and rejects missing branches", async () => {
  const { target, ts } = await lexerFragment();
  expect(await Bun.file(target).text()).toBe(ts);
  const scan = (s: string) => [...tokenize(s, FrontmatterAllowed.Yes)];
  for (const [input, method] of [["---", "frontmatter"],
    ['br""', "raw_double_quoted_string"], ['r""', "raw_double_quoted_string"]]) {
    expect(() => scan(input)).toThrow("untranslated: " + method);
  }
  const input = await Bun.file(import.meta.dir + "/../tests/fixtures/hello.rs").text();
  const source = input.replace("Hello, world!", "你好👩🏽‍💻");
  const tokens = scan(source);
  expect(tokens.length).toBe(17);
  expect(tokens[11].kind).toMatchObject({tag: TokenKind.Literal});
  expect(tokens[11].len).toBe(Buffer.byteLength('"你好👩🏽‍💻"'));
  expect(tokens.reduce((n, t) => n + t.len, 0)).toBe(Buffer.byteLength(source));
});

test("lookahead distinguishes b/c identifiers from byte and C string constructors",()=>{
  const scan=(s:string)=>[...tokenize(s,FrontmatterAllowed.Yes)];
  for(const text of ["b","c","crab","bravo","c中文","b變數"]) {
    expect(scan(text)).toEqual([{kind:TokenKind.Ident,len:Buffer.byteLength(text)}]);
  }
  for(const [prefix,tag] of [["b",LiteralKind.ByteStr],["c",LiteralKind.CStr]] as const) {
    for(const terminated of [true,false]) {
      const text=prefix+'"abc'+(terminated?'"':"");
      expect(scan(text)).toEqual([{kind:{tag:TokenKind.Literal,kind:{tag,terminated},suffix_start:text.length},len:text.length}]);
    }
  }
});

test("lifetimes, byte literals and quoted Unicode scalars use UTF-8 offsets",()=>{
  const scan=(s:string)=>[...tokenize(s,FrontmatterAllowed.No)];
  for(const text of ["'a","'樹","'_"]){
    expect(scan(text)).toEqual([{kind:{tag:TokenKind.Lifetime,starts_with_number:false},len:Buffer.byteLength(text)}]);
  }
  expect(scan("'r#type")).toEqual([{kind:TokenKind.RawLifetime,len:7}]);
  for(const text of ["'🌱'","'樹'","'\\n'","b'x'"]){
    const len=Buffer.byteLength(text);
    const tag=text.startsWith("b")?LiteralKind.Byte:LiteralKind.Char;
    expect(scan(text)).toEqual([{kind:{tag:TokenKind.Literal,kind:{tag,terminated:true},suffix_start:len},len}]);
  }
});
