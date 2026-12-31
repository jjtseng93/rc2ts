import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {translate} from "../src/translate";
import {hostCfg} from "../src/rust";
import {similarity} from "../src/similarity";
import {assert_eq,black_box,NonZero,Option} from "../src/compat";
import {buildProbe} from "./native-audit";

const fixture=`use std::hint::black_box as opaque;
use std::num::NonZero as Positive;

fn main() {
    for (left, right, expected, note) in [
        (1, 1, 1, "🦀"),
        (18446744073709551615u64, 2u64, 9223372036854775808u64, "極限"),
        (18446744073709551615, 18446744073709551615, 1, "０"),
    ] {
        let left = Positive::new(opaque(left)).unwrap();
        let right = Positive::new(opaque(right)).unwrap();
        assert_eq!(left.div_ceil(right).get(), expected);
        assert_eq!(opaque(note), note);
    }
}`;
async function program(dir:string,rs:string){
  const root=join(dir,"compiler"),out=join(dir,"out"),file=join(root,"app/src/main.rs");
  await Bun.write(join(root,"app/Cargo.toml"),'[package]\nname="app"\nversion="0.1.0"\nedition="2021"\n');
  await Bun.write(file,rs);
  const compile=async(arch:string)=>{
    const index=moduleIndex(root,out,hostCfg(arch)),target=index.target(file);
    const ts=translate(rs,target,index.resolver(file,target,()=>undefined,true));
    await Bun.write(target,ts);
    await index.writePaths(new Map([[file,ts]]));
    return {ts,target};
  };
  const {ts,target}=await compile("arm64");
  expect((await compile("x64")).ts).toBe(ts);
  return {ts,target,out};
}

for(const [label,source] of [
  ["upstream",readFileSync(join(import.meta.dir,"../compiler/rustc_codegen_gcc/tests/run/nonzero_div_ceil.rs"),"utf8")],
  ["aliases, mixed tuple slots and full-width integers",fixture],
]){
  test("checked array iteration in JIT and native AOT: "+label,async()=>{
    const dir=mkdtempSync(join(tmpdir(),"rc2ts-iteration-"));
    try{
      const {ts,target,out}=await program(dir,source);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      expect(ts).toContain(".div_ceil(");
      expect(ts).toContain(").unwrap()");
      if(source===fixture){
        expect(ts).toContain("black_box as opaque");
        expect(ts).toContain("NonZero as Positive");
        expect(ts).toContain("18446744073709551615n");
        expect(ts).toContain("9223372036854775808n");
      }
      const {probe,causes,log}=buildProbe(dir,target,join(out,"tsconfig.json"));
      expect(causes,log).toBe(0);
      for(const args of [[process.execPath,target],[probe]]){
        const p=Bun.spawnSync(args);
        expect(p.exitCode,p.stderr.toString()).toBe(0);
        expect(p.stdout.toString()).toBe("");
      }
    }finally{rmSync(dir,{recursive:true,force:true});}
  },60_000);
}

test("tuple widths and bindings are checked before emitting a numeric loop",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-width-"));
  try{
    for(const [before,after] of [
      ["18446744073709551615u64","18446744073709551616u64"],
      ["2u64","2u32"],
      ["(1, 1, 1,","(1, 1,"],
      ["left, right, expected","left, left, expected"],
      ["1, 1, 1,","1i8, 1, 1,"],
      ["div_ceil(right)","div_ceil(note)"],
      ["Positive::new(opaque(left))","Positive::new(opaque(note))"],
      ["std::hint::black_box","other::hint::black_box"],
      ["std::num::NonZero","other::num::NonZero"],
      ["assert_eq!(opaque(note), note)","assert_eq!(opaque(note), expected)"],
    ])await expect(program(dir,fixture.replace(before,after))).rejects.toThrow();
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test("checked division and opaque values keep their runtime semantics",()=>{
  const tag={name:"山🦊"};
  expect(black_box(tag)).toBe(tag);
  expect(black_box(false)).toBe(false);
  expect(black_box(0n)).toBe(0n);
  expect(()=>Option(NonZero.new(0)).unwrap()).toThrow();
  expect(()=>Option(NonZero.new(0n)).unwrap()).toThrow();
  expect(()=>NonZero.new(0x1_0000_0000)).toThrow();
  expect(()=>NonZero.new(0x1_0000_0000_0000_0000n)).toThrow();
  const number=(n:number)=>Option(NonZero.new(n)).unwrap();
  for(const a of [1,2,10,255,65535,0xffff_fffe,0xffff_ffff]){
    for(const b of [1,2,3,255,65535,0xffff_fffe,0xffff_ffff]){
      expect(number(a).div_ceil(number(b)).get()).toBe(Number((BigInt(a)+BigInt(b)-1n)/BigInt(b)));
    }
  }
});
test("standalone translation uses the same checked methods without an external runtime",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-standalone-"));
  try{
    const {withoutNativeLibrary}=await import("../src/argument-prelude");
    const target=join(dir,"single.ts");
    const ts=translate(fixture,target);
    expect(ts).not.toContain("@rc2ts");
    expect(ts).not.toMatch(/^\s*import\s+|\bimport\s*\(\s*["']\./m);
    expect(similarity(fixture,withoutNativeLibrary(ts))).toBeGreaterThanOrEqual(.6);
    await Bun.write(target,ts);
    const {probe,causes,log}=buildProbe(dir,target,null);
    expect(causes,log).toBe(0);
    for(const args of [[process.execPath,target],[probe]]){
      const r=Bun.spawnSync(args,{cwd:dir});
      expect(r.exitCode,r.stderr.toString()).toBe(0);
    }
    const bad=translate(fixture.replace("(1, 1, 1,", "(1, 0, 1,"),target);
    await Bun.write(target,bad);
    const checked=buildProbe(dir,target,null);
    expect(checked.causes,checked.log).toBe(0);
    for(const args of [[process.execPath,target],[checked.probe]]){
      const r=Bun.spawnSync(args,{cwd:dir});
      expect(r.exitCode).not.toBe(0);
      expect(r.stderr.toString()).toContain("Option::unwrap");
    }
    expect(()=>translate(fixture.replace("std::hint::black_box","other::hint::black_box"))).toThrow();
    expect(()=>translate(fixture.replace("std::num::NonZero","other::num::NonZero"))).toThrow();
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);
test("the same unsigned constructors and assertions work without a loop",async()=>{
  const sample=`use core::num::NonZero;
use core::hint::black_box;
fn main() {
    let numerator = NonZero::new(black_box(100u16)).unwrap();
    let denominator = NonZero::new(3u16).unwrap();
    assert_eq!(numerator.div_ceil(denominator).get(), 34);
}`;
  const ts=translate(sample);
  expect(ts).toContain("numerator.div_ceil(denominator).get()");
  expect(()=>translate(sample.replace("3u16","3u8"))).toThrow();
  expect(()=>translate(sample.replace("100u16","65536u16"))).toThrow();
  expect(()=>translate(sample.replace("let numerator","let Option = 0u16; let numerator"))).toThrow();
  const result=Bun.spawnSync([process.execPath,"-"],{stdin:Buffer.from(ts)});
  expect(result.exitCode,result.stderr.toString()).toBe(0);
});
test("mixed scalar assertions compare the original primitive types without coercion",()=>{
  for(const value of [null,false,true,0,-1,0n,0xffff_ffff_ffff_ffffn,"","字🦀"]){
    assert_eq(value,value);
  }
  expect(()=>assert_eq(0n,0)).toThrow("values differ");
  expect(()=>assert_eq(0,"0")).toThrow("values differ");
  expect(()=>assert_eq(null,false)).toThrow("values differ");
  expect(()=>assert_eq(false,null)).toThrow("expected None");
  expect(()=>assert_eq(1n,0n,"自訂訊息 🦀")).toThrow("自訂訊息 🦀");
});

test("Option.ok_or_else uses the shared Result type and evaluates its fallback only on None",()=>{
  let calls=0;
  const fail=()=>{calls++;return "缺少🍓";};
  const ok:import("../src/compat").Result<number,string>=Option(0).ok_or_else(fail);
  expect(ok).toEqual({ok:true,value:0});
  expect(calls).toBe(0);
  const err:import("../src/compat").Result<number,string>=Option<number>(null).ok_or_else(fail);
  expect(err).toEqual({ok:false,error:"缺少🍓"});
  expect(calls).toBe(1);
});
