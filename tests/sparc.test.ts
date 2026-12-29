import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {flagSource} from "./payload-flag-rules";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {auditProbe,buildProbe} from "./native-audit";
import {ArgAttribute} from "../output/rustc_target/src/callconv";
import {MutU64} from "../src/compat";
import {Align,Float,Float_align,TargetDataLayout} from "../output/rustc_abi/src/lib.receivers";

const root=join(import.meta.dir,".."),compiler=join(root,"compiler"),output=join(root,"output");
const id="rustc_target/src/callconv",entries=["sparc64"];
const read=(f:string)=>readFileSync(f,"utf8");

test("word arrays and recursive layout traversal preserve source bindings and limits",()=>{
  const work=mkdtempSync(join(tmpdir(),"rc2ts-slots-"));
  try{
    const flags=flagSource(join(work,"flags"));
    for(const arch of ["arm64","x64"]){
      const db=moduleIndex(compiler,work,hostCfg(arch),undefined,undefined,[flags]);
      for(const key of entries){
        const file=join(compiler,id,key+".rs"),to=db.target(file),source=read(file);
        const render=(s:string)=>translate(s,to,db.resolver(file,to,()=>undefined,true));
        const ts=render(source);
        expect(read(join(output,id,key+".ts"))).toEndWith(ts);
        expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
        if(arch==="x64")continue;
        const altered=source.replaceAll("double_words","欄位").replaceAll("classify_arg","分類").replace("from_bytes(32)","from_bytes(24)");
        expect(render(altered)).toContain("const 欄位=Array.from");
        expect(render(altered)).toContain("分類(cx,ret,Size.from_bytes(24),new MutU64(0n))");
        for(const [a,b] of [["offset.bytes_usize() / 8","offset.bytes_usize() / 4"],
          ["ARGUMENT_REGISTERS: usize = 8","ARGUMENT_REGISTERS: usize = 6"],
          ["from_bytes(32)","from_bytes(33)"],["attrs |= ArgAttribute::InReg","attrs |= ArgAttribute::NoAlias"],
          ["target_spec().os","target_spec().env"],["double_words[index + 1]","double_words[index + 2]"],
          ["float.align(cx)","float.size(cx)"],["arg_layout.field(cx, i)","arg_layout.field(cx, 0)"]]){
          expect(source).toContain(a);
          expect(()=>render(source.replace(a,b)),a).toThrow();
        }
        const release=hostCfg(arch);
        release.delete("debug_assertions");
        const optimized=moduleIndex(compiler,work,release,undefined,undefined,[flags]);
        const fast=translate(source,to,optimized.resolver(file,to,()=>undefined,true));
        expect(fast).toContain("new MutU64(0n,false)");
        expect(similarity(source,fast)).toBeGreaterThanOrEqual(.6);
      }
    }
  }finally{rmSync(work,{recursive:true,force:true});}
},150_000);

test("context fields, unit constants and exact register counts",()=>{
  const dl={f16_align:Align.FOUR,f32_align:Align.EIGHT,f64_align:Align.MAX,f128_align:Align.ONE} as TargetDataLayout;
  const cx={data_layout(){return dl}};
  expect([Float.F16,Float.F16B,Float.F32,Float.F64,Float.X87F80,Float.F128,Float.PpcF128]
    .map(t=>Float_align(t,cx).bytes())).toEqual([4n,4n,8n,Align.MAX.bytes(),1n,1n,1n]);
  expect(ArgAttribute.empty()).toEqual([0]);
  const max=0xffff_ffff_ffff_ffffn;
  expect(new MutU64(max,false).add(1n)).toBe(0n);
  expect(()=>new MutU64(max,true).add(1n)).toThrow();
  if(false){
    // @ts-expect-error align requires a data-layout provider
    Float_align(Float.F32,{});
  }
});

test("aligned pairs, mixed halves and transparent unions through a native caller",()=>{
  const work=mkdtempSync(join(tmpdir(),"rc2ts-sparc-aot-"));
  try{
    for(const key of entries)expect(auditProbe(work,join(output,id,key+".ts")).causes).toBe(0);
    const caller=join(import.meta.dir,"sparc-aot.ts"),native=buildProbe(work,caller);
    expect(native.causes,native.log).toBe(0);
    const jit=Bun.spawnSync([process.execPath,caller]),run=Bun.spawnSync([native.probe]);
    expect(jit.exitCode,jit.stderr.toString()).toBe(0);
    expect(run.exitCode,run.stderr.toString()).toBe(0);
    expect(run.stdout.toString()).toBe(jit.stdout.toString());
    expect(jit.stdout.toString().trim().split("\n")).toEqual([
      "zst true","pad 0","prefix 0 undefined 16n Float 16n 0",
      "pad 0","prefix 0 undefined 16n Float 16n 0","pad 0",
      "prefix 0 undefined 8n Integer 8n 0","pad 0","prefix 0 undefined 8n Integer 8n 0",
      "pad 0","prefix 0 undefined 16n Float 16n 0","pad 0",
      "prefix 2 Integer 1n Integer 0n 0","pad 0","prefix 2 Float 1n Integer 0n 64",
      "pad 0","prefix 2 Float 1n Integer 0n 64","extend 64n",
      "extend 64n","extend 64n","extend 64n",
      "pad 0","prefix 2 Float 1n Integer 0n 64","pad 0",
      "prefix 2 Float 1n Integer 0n 64","pad 0","prefix 3 Float 1n Integer 0n 64",
      "pad 0","prefix 3 Float 1n Integer 0n 64","reg Integer 8n",
      "reg Integer 8n","pad 0","prefix 2 Float 1n Integer 0n 64",
      "pad 0","prefix 2 Float 1n Integer 0n 64","pad 0",
      "prefix 4 Float 1n Integer 0n 64","pad 0","prefix 4 Float 1n Integer 0n 64",
      "indirect","indirect","pad 0",
      "prefix 0 undefined 8n Integer 8n 0","pad 0","prefix 0 undefined 8n Integer 8n 0",
      "pad 0","prefix 0 undefined 8n Float 8n 0","pad 0",
      "prefix 0 undefined 8n Float 8n 0","indirect","indirect",
      "ignored","extend 64n","pad 1",
      "prefix 0 undefined 16n Float 16n 0"
    ]);
  }finally{rmSync(work,{recursive:true,force:true});}
},120_000);
