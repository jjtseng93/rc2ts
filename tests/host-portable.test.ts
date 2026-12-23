import {expect,test} from "bun:test";
import {existsSync,mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {f32,f64,i8,i16,i64,Mask,ptr,Simd,u8,u64,usize} from "../src/host-api";
import {wordProgram} from "../src/host-word-program";
import {moduleIndex} from "../src/modules";
import {configuredItems,hostCfg,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {sourceOptions} from "../src/source-options";
import {translate} from "../src/translate";
import {buildProbe} from "./native-audit";

function execute(dir:string,target:string,out:string){
  const {causes,probe,log}=buildProbe(dir,target,join(out,"tsconfig.json"));
  expect(causes,log).toBe(0);
  for(const cmd of [[process.execPath,target],[probe]]){
    const run=Bun.spawnSync(cmd,{cwd:out});
    expect(run.exitCode,run.stderr.toString()).toBe(0);
    expect(run.stdout.toString()).toBe("");
  }
}

test("typed SIMD lanes saturate, narrow and copy by value",()=>{
  const pair=Simd.int(i8,2),min=pair.splat(-128n);
  const input=[-128n,127n],x=pair.from_array(input);
  input[0]=88n;
  x.to_array()[1]=0n;
  expect(x.to_array()).toEqual([-128n,127n]);
  expect(x.saturating_add(pair.splat(1n)).to_array()).toEqual([-127n,127n]);
  expect(x.saturating_sub(pair.splat(1n)).to_array()).toEqual([-128n,126n]);
  expect(min.saturating_neg().to_array()).toEqual([127n,127n]);
  expect(x.saturating_abs().to_array()).toEqual([127n,127n]);
  const u=Simd.int(u64,2).from_array([u64.MAX,0n]);
  expect(u.saturating_add(u).to_array()).toEqual([u64.MAX,0n]);
  expect(u.saturating_sub(u).to_array()).toEqual([0n,0n]);
  expect(()=>u.saturating_abs()).toThrow();
  expect(()=>x.saturating_add(u)).toThrow();
  expect(()=>pair.from_array([1n])).toThrow();
  expect(()=>pair.splat(128n)).toThrow();
  expect(Simd.float(f32,2).from_array([16777217,-0]).to_array()).toEqual([16777216,-0]);
  expect(Simd.float(f64,4).from_array([NaN,-Infinity,Infinity,-2.9]).cast(i64).to_array())
    .toEqual([0n,i64.MIN,i64.MAX,-2n]);
});

test("SIMD indexing checks usize before conversion, disabled null lanes and repeated addresses",()=>{
  const words=Simd.int(i16,4),indices=Simd.int(usize,4).from_array([1n,usize.MAX,0n,1n]);
  expect(words.gather_or_default([8n,9n],indices).to_array()).toEqual([9n,0n,8n,9n]);
  const dest=new BigInt64Array(3);
  words.from_array([5n,6n,7n,8n]).scatter(dest,indices);
  expect(Array.from(dest)).toEqual([7n,8n,0n]);
  const local={value:8n},ptrs=Simd.from_array([ptr.null_mut(),local,local,local]);
  const mask=Mask.from_array([false,true,true,false]);
  const values=Simd.int(u8,4).from_array([5n,6n,7n,8n]);
  expect(Simd.gather_select_ptr(ptrs,mask,values).to_array()).toEqual([5n,8n,8n,8n]);
  values.scatter_select_ptr(ptrs,mask);
  expect(local.value).toBe(7n);
  const active=[true,false,false,false];
  expect(()=>Simd.gather_select_ptr(ptrs,active,values)).toThrow("null pointer");
  expect(()=>values.scatter_select_ptr(ptrs,active)).toThrow("null pointer");
  expect(()=>values.scatter_select_ptr(ptrs,[false])).toThrow();
  expect(()=>words.gather_or_default([],values)).toThrow();
});

test.skipIf(!existsSync("../rust/library/portable-simd/crates/core_simd/src/vector.rs"))("portable SIMD traits and aliases resolve through the actual std prelude",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-portable-"));
  try{
    const root=join(import.meta.dir,"../compiler"),{targets}=sourceOptions(["--compiler-targets"]);
    const file=join(root,"rustc_codegen_gcc/tests/run/simd.rs"),source=readFileSync(file,"utf8");
    let previous:string|undefined;
    for(const arch of ["arm64","x64"]){
      const out=join(dir,arch),cfg=hostCfg(arch);
      const index=moduleIndex(root,out,cfg,undefined,"../rust/library",undefined,undefined,undefined,undefined,targets);
      const target=index.target(file),resolver=index.resolver(file,target,()=>undefined,true);
      const ts=translate(source,target,resolver);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      expect(ts).toContain("black_box(values).saturating_add(black_box(ones)).to_array()");
      expect(ts).toContain("Simd.gather_select_ptr(black_box(ptrs), black_box(mask)");
      expect(ts).toContain("vals.scatter_select_ptr(black_box(ptrs), black_box(mask))");
      expect(ts).toContain("i32x4.gather_or_default(black_box(values), black_box(indices))");
      if(previous)expect(ts).toBe(previous);
      previous=ts;
      await Bun.write(target,ts);
      await index.writePaths(new Map([[file,ts]]));
      execute(dir,target,out);
      const absent=moduleIndex(root,join(out,"no-std"),cfg,undefined,undefined,undefined,undefined,undefined,undefined,targets);
      const isolated=absent.resolver(file,absent.target(file),()=>undefined,true);
      const rows=(text:string)=>configuredItems(rustTokens(text,"docs"),cfg).tokens;
      expect(wordProgram(rows(source),isolated.recordIndex!,cfg)).toBeUndefined();
      for(const [a,b] of [
        ["i32::MIN + 1","i32::MIN - 1"],["u32x4::splat(1)","u32x4::splat(-1)"],
        ["&mut destination","&destination"],["[0i32; 8]","[0i32; 4]"],["usizex4","u32x4"],
        ["*const u8, 4","*const u8, 2"],["&raw const val","&raw mut val"],["null_mut()","null()"],
        ["false, true, false, true","false, true"],["let mut val1","let val1"],
        ["unsafe { vals.scatter_select_ptr(black_box(ptrs), black_box(mask)) }",
         "vals.scatter_select_ptr(black_box(ptrs), black_box(mask))"],
        ["1.9, -4.5","1.000000059604644775390625, -4.5"],[".cast::<i32>()",".cast::<i128>()"],
        ["u32x4::from_array","i32x4::from_array"],[".saturating_abs()",".saturating_abs(1)"],
      ]){
        expect(source).toContain(a);
        expect(wordProgram(rows(source.replace(a,b)),resolver.recordIndex!,cfg),b).toBeUndefined();
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);

test("named aliases, width and trait checks survive renaming and nonstandard lane values",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-portable-alias-"));
  try{
    const root=join(dir,"src"),out=join(dir,"out"),file=join(root,"lanes.rs");
    const source=`#![feature(portable_simd)]
use core::hint::black_box as keep;
use core::simd::prelude::{i16x2 as Pair, usizex2 as Order, SimdInt};
fn reverse() {
    let words = Pair::from_array([i16::MIN, 11]);
    let deltas = Pair::splat(3);
    assert_eq!(keep(words).saturating_sub(deltas).to_array(), [i16::MIN, 8]);
    assert_eq!(words.saturating_neg().to_array(), [i16::MAX, -11]);
    let mut out = [7i16; 3];
    let before = out;
    words.scatter(&mut out, Order::from_array([1, 0]));
    assert_eq!(out, [11, i16::MIN, 7]);
    assert_eq!(before, [7, 7, 7]);
}
fn main() { reverse(); }`;
    await Bun.write(file,source);
    const cfg=hostCfg(),index=moduleIndex(root,out,cfg,new Map(),undefined,[],new Map(),new Map(),new Map(),{roots:["lanes.rs"]});
    const target=index.target(file),resolver=index.resolver(file,target,()=>undefined,true);
    const run=(text:string)=>wordProgram(configuredItems(rustTokens(text,"docs"),cfg).tokens,resolver.recordIndex!,cfg);
    const ts=translate(source,target,resolver);
    expect(run(source)).toBe(ts);
    expect(ts).toContain("black_box as keep");
    expect(ts).toContain("const Pair = Simd.int(i16, 2);");
    expect(ts).toContain("keep(words).saturating_sub(deltas)");
    for(const [a,b] of [
      ["i16::MIN, 11","i16::MIN, 11, 12"],["i16::MIN, 11","i16::MIN, 32768"],
      [", SimdInt",""],["saturating_sub(deltas)","saturating_sub(out)"],
      ["i16x2 as Pair","u16x2 as Pair"],["Pair::splat(3)","Pair::splat(3u16)"],
      ["let before","let Array"],["[7i16; 3]","[7i32; 3]"],["let words","let Simd"],
    ]){
      expect(source).toContain(a);
      expect(run(source.replace(a,b)),b).toBeUndefined();
    }
    await Bun.write(target,ts);
    await index.writePaths(new Map([[file,ts]]));
    execute(dir,target,out);
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);
