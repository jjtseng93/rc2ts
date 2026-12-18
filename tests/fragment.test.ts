import { expect, test } from "bun:test";
import { functionFragment } from "../src/fragment";
import { lexerFragment } from "../src/lexer-fragment";
import { FrontmatterAllowed, TokenKind, tokenize } from "../output/rustc_lexer/src/lib.partial";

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
  for (const [input, method] of [["---", "frontmatter"], ["//", "line_comment"], ["/*", "block_comment"],
    ["b", "c_or_byte_string"], ["0", "number"], ["'a", "lifetime_or_char"], ['r""', "raw_double_quoted_string"]]) {
    expect(() => scan(input)).toThrow("untranslated: " + method);
  }
  const input = await Bun.file(import.meta.dir + "/../examples/hello.rs").text();
  const source = input.replace("Hello, world!", "你好👩🏽‍💻");
  const tokens = scan(source);
  expect(tokens.length).toBe(17);
  expect(tokens[11].kind).toMatchObject({tag: TokenKind.Literal});
  expect(tokens[11].len).toBe(Buffer.byteLength('"你好👩🏽‍💻"'));
  expect(tokens.reduce((n, t) => n + t.len, 0)).toBe(Buffer.byteLength(source));
});
