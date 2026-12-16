import { expect, test } from "bun:test";
import { checkSimilarity, similarity } from "../src/similarity";
import { translate } from "../src/translate";

test("normalize comments but keep markers in strings", () => {
  expect(similarity('/* a /* b */ c */ "https://a" // x', '"https://a"')).toBe(1);
  expect(similarity('"https://a"', '"https://b"')).toBeLessThan(1);
  expect(similarity('a b', 'ab /* c */')).toBe(1);
});

test("60% passes, lower scores stop", () => {
  expect(checkSimilarity("test.rs", "abcde", "abcXY")).toContain("60.00%");
  expect(() => checkSimilarity("test.rs", "abcde", "abXYZ")).toThrow("低於 60%");
});

test("entry.rs passes the compiler translation gate", async () => {
  const rs = await Bun.file(import.meta.dir + "/../compiler/rustc_ast/src/entry.rs").text();
  expect(similarity(rs, translate(rs))).toBeGreaterThanOrEqual(0.6);
});

test("ignore Rust attributes but preserve literals, indexing and surrounding code", () => {
  const rs = `#![allow(dead_code)]
    #[cfg_attr(test, doc = r#"]"#, nested([1, 2]))]
    #[doc = "not ]"] /* next */ #[other(/* ] */ ']')]
    foo[1]`;
  expect(similarity(rs, "foo[1]")).toBe(1);
  expect(similarity('"#[foo]"', '""')).toBeLessThan(1);
  expect(() => similarity("#[inline", "")).toThrow();
});

test("Case keeps derive in a comment and uses numeric variants", async () => {
  const rs = await Bun.file(import.meta.dir + "/../compiler/rustc_ast/src/util/case.rs").text();
  const ts = translate(rs);
  expect(ts).toContain("// #[derive(Copy, Clone, Debug, Eq, PartialEq)]");
  expect(ts).toContain("    Sensitive,");
  expect(similarity(rs, ts)).toBeCloseTo(0.86842, 5);
});
