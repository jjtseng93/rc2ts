import {expect,test} from "bun:test";
import {compilerDependencies,auditExample,meetsSourceGate} from "./example-audit";

test("the structure and whole-file gates are independent",()=>{
  expect(meetsSourceGate(0.6,[])).toBeTrue();
  expect(meetsSourceGate(0.59999,[])).toBeFalse();
  expect(meetsSourceGate(0.9,["Aggregates"])).toBeFalse();
});

test("the native argv library is excluded but the entire program is scored",async()=>{
  const source=await Bun.file("examples/arithmetic.rs").text();
  const sum=auditExample(source);
  expect(sum.passed).toBeTrue();
  const withFunction=auditExample("fn increment(n:i32)->i32{n+1}\n"+source);
  expect(withFunction.ts).toContain("function increment");
  expect(withFunction.score).not.toBe(sum.score);
});

test("all examples are complete source translations, independent of the machine-code backend",async()=>{
  const deps=await compilerDependencies();
  expect(deps).toEqual([]);
  for(const file of new Bun.Glob("examples/**/*.rs").scanSync(".")){
    const result=auditExample(await Bun.file(file).text(),deps);
    expect(result.passed,file+" "+result.score).toBeTrue();
    expect(result.ts).not.toMatch(/\b__(place|mono)\d/);
  }
});
