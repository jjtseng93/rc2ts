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

test("long import comparisons retain exact Unicode edit distance and the 60 percent boundary",()=>{
  // Independent scalar reference for inputs without comments or whitespace.
  function reference(input:string,output:string) {
    const a=[...input],b=[...output];
    let previous=Array.from({length:b.length+1},(_,i)=>i);
    for (let i=1;i<=a.length;i++) {
      const row=[i];
      for (let j=1;j<=b.length;j++) {
        row.push(Math.min(row[j-1]+1,previous[j]+1,previous[j-1]+Number(a[i-1]!==b[j-1])));
      }
      previous=row;
    }
    return 1-previous[b.length]/Math.max(a.length,b.length);
  }
  const unicode="λ😀👩‍💻漢字".repeat(42);
  for (const width of [255,256,257,291]) {
    const a=[...unicode].slice(0,width).join("");
    const b="別名"+a.replaceAll("漢","h").replaceAll("👩","👨")+"x";
    expect(similarity(a,b)).toBe(reference(a,b));
    expect(similarity(b,a)).toBe(reference(b,a));
  }
  const a="😀".repeat(500),b="😀".repeat(300)+"漢".repeat(200);
  expect(similarity("#[derive(Debug)]\n"+a+" // test",b)).toBe(0.6);
  expect(()=>checkSimilarity("test",a,b)).not.toThrow();
  expect(()=>checkSimilarity("test",a,"字"+b.slice(2))).toThrow("低於 60%");
});
