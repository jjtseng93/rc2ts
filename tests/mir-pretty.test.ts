import {test,expect} from "bun:test";
import {mirPrettyFragment} from "../src/mir-pretty-fragment";
import {emitMir} from "../src/rustc-output";
import {buildMir,CompilerQueries} from "../src/rustc";
import {CompilerInput,Session} from "../src/interface";
import {parse} from "../output/rustc_interface/src/passes.partial";

test("MIR writer regenerates and checks upstream successor labels",async()=>{
  const {target,ts}=await mirPrettyFragment();
  expect(await Bun.file(target).text()).toBe(ts);
  const text=await Bun.file("compiler/rustc_middle/src/mir/pretty.rs").text();
  await expect(mirPrettyFragment(text.replaceAll('"otherwise".into()','"miss".into()'))).rejects.toThrow();
});

test("MIR text exposes bindings, checked results, assertions and call arguments",async()=>{
  const body=await buildMir("tests/fixtures/arithmetic.rs");
  const text=emitMir(body);
  expect(text).toContain("debug a => _1;");
  expect(text).toContain("debug b => _2;");
  expect(text).toContain("StorageLive(_1);");
  expect(text).toContain("_2 = const 20_i32;");
  expect(text).toContain("_10 = AddWithOverflow(copy _8, copy _9);");
  expect(text).toContain('assert(!move (_10.1: bool), "attempt to compute `{} + {}`, which would overflow"');
  expect(text).toContain("[success: bb1, unwind continue]");
  expect(text).toContain("_7 = move (_10.0: i32);");
  expect(text).toContain('const b"\\xc0\\x01\\n\\x00"');
  expect(text).toContain("StorageDead(_1);");
  expect(text).not.toContain("at bytes");
  expect(emitMir(body,true)).toMatch(/bb0\[1\]: scope \d+ at bytes \d+\.\.\d+/);
});

test("MIR short circuit, casts, diagnostic arguments and Unicode shadowing",async()=>{
  const src=`fn main(){
    let 值=3i16;
    let mut 值=值;
    值>>=1i8;
    let b=false && 值 / 0 > 0;
    println!("🚀{}",b);
  }`;
  const session=new Session({input:CompilerInput.Str("ops.rs",src)});
  const text=emitMir(new CompilerQueries(session,await parse(session)).mir_built());
  expect(text.match(/debug 值 => _\d+;/g)).toHaveLength(2);
  expect(text).toContain("let mut _2: i16;");
  expect(text).toMatch(/switchInt\(.+\) -> \[0: bb\d+, otherwise: bb\d+\]/);
  expect(text).toContain(" as u8 (IntToInt)");
  expect(text).toContain("attempt to shift right by `{}`");
  expect(text).toContain("attempt to divide `{}` by zero");
});
