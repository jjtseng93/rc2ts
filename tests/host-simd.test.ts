import {expect,test} from "bun:test";
import {existsSync,mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {assert_lanes_eq,simd_maximum_number_nsz,simd_minimum_number_nsz,simd_transmute} from "../src/host-simd";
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

test("floating vector intrinsics select numeric lanes and copy arrays by value",()=>{
  const a={lanes:[NaN,3,NaN,-0,Infinity,1]},b={lanes:[-7,NaN,NaN,0,-Infinity,5]};
  const min=simd_minimum_number_nsz(a,b),max=simd_maximum_number_nsz(b,a);
  expect(min).toEqual([-7,3,NaN,-0,-Infinity,1]);
  expect(max).toEqual([-7,3,NaN,0,Infinity,5]);
  expect(min).toEqual(simd_minimum_number_nsz(b,a));
  expect(max).toEqual(simd_maximum_number_nsz(a,b));
  const copy=simd_transmute(a);
  copy[1]=9;
  expect(a.lanes[1]).toBe(3);
  expect(()=>assert_lanes_eq(a.lanes,a.lanes)).toThrow();
  expect(()=>assert_lanes_eq([-0],[0])).not.toThrow();
  expect(()=>assert_lanes_eq([2],[2,3])).toThrow();
  expect(()=>simd_minimum_number_nsz(a,{lanes:[0]})).toThrow();
});

test.skipIf(!existsSync("../rust/library/core/src/intrinsics/simd/mod.rs"))("upstream floating SIMD glob names come from the selected library tree",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-vector-"));
  try{
    const root=join(import.meta.dir,"../compiler"),{targets}=sourceOptions(["--compiler-targets"]);
    const file=join(root,"rustc_codegen_cranelift/example/float-minmax-pass.rs"),source=readFileSync(file,"utf8");
    let previous:string|undefined;
    for(const arch of ["arm64","x64"]){
      const out=join(dir,arch),cfg=hostCfg(arch);
      const index=moduleIndex(root,out,cfg,undefined,"../rust/library",undefined,undefined,undefined,undefined,targets);
      const target=index.target(file),resolver=index.resolver(file,target,()=>undefined,true);
      const ts=translate(source,target,resolver);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      expect(ts).toContain("class f32x4");
      expect(ts).toContain("into_array(): Lanes<f32, 4>");
      expect(ts).toContain("simd_minimum_number_nsz(y, n)");
      expect(ts).not.toContain("from_bits");
      if(previous)expect(ts).toBe(previous);
      previous=ts;
      await Bun.write(target,ts);
      await index.writePaths(new Map([[file,ts]]));
      execute(dir,target,out);
      const absent=moduleIndex(root,join(out,"no-std"),cfg,undefined,undefined,undefined,undefined,undefined,undefined,targets);
      const isolated=absent.resolver(file,absent.target(file),()=>undefined,true);
      const configured=configuredItems(rustTokens(source,"docs"),cfg);
      expect(wordProgram(configured.tokens,isolated.recordIndex!,cfg)).toBeUndefined();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);

test("alias and layout validation follow the source vector and method declarations",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-vector-alias-"));
  try{
    const root=join(dir,"src"),out=join(dir,"out"),file=join(root,"pairs.rs");
    const source=`#![feature(repr_simd, core_intrinsics)]
use core::intrinsics::simd::{simd_minimum_number_nsz as lower, simd_maximum_number_nsz as upper};
use core::mem::transmute as bits;
#[repr(simd)]
#[derive(Clone,Copy)]
struct Pair([f64; 2]);
impl Pair {
    fn unpack(self) -> [f64; 2] { unsafe { bits(self) } }
}
fn pairs() {
    let x = Pair([1.0, -9.5]);
    let y = Pair([f64::NAN, 7.0]);
    unsafe {
        let z = lower(x, y);
        assert_eq!(z.unpack(), x.unpack());
        let z = upper(y, x);
        let expected = Pair([1.0, 7.0]);
        assert_eq!(z.unpack(), expected.unpack());
    }
}
fn main() { pairs(); }`;
    await Bun.write(file,source);
    const cfg=hostCfg(),index=moduleIndex(root,out,cfg,new Map(),undefined,[],new Map(),new Map(),new Map(),{roots:["pairs.rs"]});
    const target=index.target(file),resolver=index.resolver(file,target,()=>undefined,true);
    const run=(text:string)=>wordProgram(configuredItems(rustTokens(text,"docs"),cfg).tokens,resolver.recordIndex!,cfg);
    const ts=translate(source,target,resolver);
    expect(run(source)).toBe(ts);
    expect(ts).toContain("simd_transmute as bits");
    expect(ts).toContain("simd_minimum_number_nsz as lower");
    expect(ts).toContain("simd_maximum_number_nsz as upper");
    expect(ts).toContain("let $z = new Pair(upper(y, x));");
    for(const [a,b] of [
      ["repr(simd)","repr(C)"],["Clone,Copy","Clone"],["Clone,Copy","Clone,Copy,External"],
      ["[f64; 2]","[f32; 2]"],["[f64; 2]","[f64; 3]"],["-> [f64; 2]","-> [f64; 1]"],
      ["bits(self)","bits(other)"],["bits(self)","other(self)"],["unsafe { bits(self) }","bits(self)"],
      ["f64::NAN","f32::NAN"],["1.0, -9.5","1.0, 2.0, 3.0"],
      ["z.unpack()","z.into_array()"],["lower(x, y)","lower(x)"],["upper(y, x)","unknown(y, x)"],
      ["unsafe {\n        let","{\n        let"],["core::intrinsics","core::other"],
    ]){
      expect(source).toContain(a);
      expect(run(source.replace(a,b)),b).toBeUndefined();
    }
    await Bun.write(target,ts);
    await index.writePaths(new Map([[file,ts]]));
    execute(dir,target,out);
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);
