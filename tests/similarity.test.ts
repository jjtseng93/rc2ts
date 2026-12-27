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

test("cross-word carries agree with the scalar recurrence at every final bit",()=>{
  const symbols=Array.from("甲乙丙👩🏽‍💻αβa");
  let seed=1883;
  function sample(n:number){
    let s="";
    while(n--){
      seed=(Math.imul(seed,1664525)+1013904223)>>>0;
      s+=symbols[seed%symbols.length];
    }
    return s;
  }
  for(let bit=0;bit<32;bit++){
    const a=sample(256+bit),b=sample(319-bit),x=[...a],y=[...b];
    const row=Uint32Array.from({length:y.length+1},(_,i)=>i);
    for(let i=1;i<=x.length;i++){
      let diagonal=row[0];
      row[0]=i;
      for(let j=1;j<=y.length;j++){
        const above=row[j];
        row[j]=Math.min(above+1,row[j-1]+1,diagonal+Number(x[i-1]!==y[j-1]));
        diagonal=above;
      }
    }
    const expected=1-row[y.length]/y.length;
    expect(similarity(a,b)).toBe(expected);
    expect(similarity(b,a)).toBe(expected);
    const suffix="\u{10ffff}";
    expect(similarity(a,a+suffix)).toBe(1-1/(x.length+1));
  }
});
