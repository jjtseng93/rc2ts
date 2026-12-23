import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {ctlz,cttz} from "../src/host-counts";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {buildProbe} from "./native-audit";

const upstream=readFileSync(join(import.meta.dir,"../compiler/rustc_codegen_gcc/tests/run/int_intrinsics.rs"),"utf8");

async function render(dir:string,source:string,arch:string,provider?:string){
  const root=join(dir,"input"),out=join(dir,"out"),relative=provider?"app/src/main.rs":"entry.rs",file=join(root,relative);
  if(provider){
    await Bun.write(join(root,"app/Cargo.toml"),'[package]\nname="demo"\nedition="2024"\n[dependencies]\nmini_core={path="../lib"}');
    await Bun.write(join(root,"lib/Cargo.toml"),'[package]\nname="mini_core"\nedition="2024"');
    await Bun.write(join(root,"lib/src/lib.rs"),provider);
  }
  await Bun.write(file,source);
  const index=moduleIndex(root,out,hostCfg(arch),new Map(),undefined,[],new Map(),new Map(),new Map(),{roots:[relative]});
  const target=index.target(file),resolver=index.resolver(file,target,()=>undefined,true);
  const ts=translate(source,target,resolver);
  await Bun.write(target,ts);
  await index.writePaths(new Map([[file,ts]]));
  return {target,ts,out};
}

test("generic bit counts retain the full Rust width and short-circuit at the first return",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-counts-"));
  const wrong=upstream.replace("0x80_u8, 7_u32","0x80_u8, 6_u32");
  const first=upstream.replace("0_u128, 128_u32","0_u128, 1_u32");
  const zero=first.replace("let mut res = 0;","let mut res = -1;").replace("\n    0\n}","\n    2\n}");
  const renamed=upstream.replaceAll("check","verify").replaceAll("res_ident","counter")
    .replaceAll("$input","$word").replace("::black_box;","::black_box as opaque;")
    .replace("black_box(","opaque(");
  try{
    const cases:[string,number][]=[[upstream,0],[renamed,0],[wrong,40],[first,1],[zero,0]];
    for(const [source,status] of cases){
      const {ts,target,out}=await render(dir,source,"arm64");
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      expect(ts).toContain("??");
      if(source===upstream){
        expect(ts.match(/function check\(/g)).toHaveLength(1);
        expect(ts.match(/check\(ct[lt]z,/g)).toHaveLength(40);
        expect(ts).toContain("black_box($input)");
        expect(ts).toContain("0x8000_0000_0000_0000_0000_0000_0000_0000n");
        expect((await render(dir,source,"x64")).ts).toBe(ts);
      }
      if(source===renamed)expect(ts).toContain("black_box as opaque");
      const {probe,causes,log}=buildProbe(dir,target,join(out,"tsconfig.json"));
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,target],[probe]]){
        const result=Bun.spawnSync(cmd,{cwd:dir,env:{PATH:dir,HOME:dir,TMPDIR:dir}});
        expect(result.exitCode,result.stderr.toString()).toBe(status);
        expect(result.stdout.toString()).toBe("");
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

test("an intrinsic needs its own definition, signature, widths and valid control flow",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-count-errors-"));
  try{
    for(const bad of [
      upstream.replace("#[rustc_intrinsic]",""),
      upstream.replace("T: Copy","T"),
      upstream.replace("T: Copy>(_x: T)","u32: Copy>(_x: u32)"),
      upstream.replace("-> u32;","-> i32;"),
      upstream.replace("-> u32;","-> u32 { 3 }"),
      upstream.replace("fn ctlz","fn other"),
      upstream.replace("use std::intrinsics::black_box;","fn black_box(x: u32)->u32 { x }"),
      upstream.replace("0_u128","0_i128"),
      upstream.replace("0_u128","256_u8"),
      upstream.replace("128_u32","128_u16"),
      upstream.replace("let mut res = 0;","let res = 0;"),
      upstream.replace("let mut res = 0;","let mut res = 2147483647;"),
      upstream.replace("return $res_ident;","return some_call();"),
      upstream.replace("check!(ctlz,","check!(unverified,"),
      upstream.replace("\n    0\n}","\n    res += 1;\n    0\n}"),
    ])await expect(render(dir,bad,"arm64")).rejects.toThrow();
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

test("bit counts include zero, every bit position and multiple occupied words",()=>{
  for(const bits of [8,16,32,64,128]){
    expect(ctlz(0n,bits)).toBe(bits);
    expect(cttz(0n,bits)).toBe(bits);
    for(let at=0;at<bits;at++){
      const mask=1n<<BigInt(at);
      expect(ctlz(mask|1n,bits)).toBe(bits-at-1);
      expect(cttz(mask|(1n<<BigInt(bits-1)),bits)).toBe(at);
    }
    expect(()=>ctlz(1n<<BigInt(bits),bits)).toThrow(RangeError);
    expect(()=>cttz(-1n,bits)).toThrow(RangeError);
  }
  expect(()=>cttz(0n,256)).toThrow(RangeError);
});

const wide=readFileSync(join(import.meta.dir,"../compiler/rustc_codegen_gcc/tests/run/switchint_128bit.rs"),"utf8");
const library="pub mod intrinsics { #[rustc_intrinsic] pub const fn black_box<T>(_x:T)->T; }";

test("integer match checks the upper and lower halves and preserves shadowed lets",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-wide-"));
  try{
    const cases:[string,number][]=[[wide,0]];
    for(const [i,value] of ["0","1","65"].entries())cases.push([wide.replace("64_u128",value+"_u128"),i+1]);
    for(const [i,value] of ["0","1","0xcafbadddecafbeef","0x1cafbadddecafbeef"].entries())
      cases.push([wide.replace("black_box(BIG)","black_box("+value+"_u128)"),i+4]);
    cases.push([wide.replace("::black_box;","::black_box as opaque;").replaceAll("black_box(","opaque(")
      .replace("64_u128","-64_i64").replace("64 => ()","-64 => ()"),0]);
    for(const [source,status] of cases){
      const {ts,target,out}=await render(dir,source,"arm64",library);
      if(source===wide){
        expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
        expect(ts.match(/let val = black_box\(/g)).toHaveLength(2);
        expect(ts).toContain("case 0xcafbadddecafbeefn: return 6;");
        expect((await render(dir,source,"x64",library)).ts).toBe(ts);
      }
      const {probe,causes,log}=buildProbe(dir,target,join(out,"tsconfig.json"));
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,target],[probe]]){
        const result=Bun.spawnSync(cmd,{cwd:dir,env:{PATH:dir,HOME:dir,TMPDIR:dir}});
        expect(result.exitCode,result.stderr.toString()).toBe(status);
        expect(result.stdout.toString()).toBe("");
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

test("integer match rejects a missing declaration or ambiguous width, shadow and pattern",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-wide-errors-"));
  try{
    await expect(render(dir,wide,"arm64",library.replace("#[rustc_intrinsic]",""))).rejects.toThrow();
    for(const bad of [
      wide.replace("64_u128","64"),
      wide.replace("64_u128","-1_u128"),
      wide.replace("64 => ()","64_u64 => ()"),
      wide.replace("64 => ()","1 => ()"),
      wide.replace("_ => return 3,",""),
      wide.replace("_ => return 3,","_ => return 3, 4 => (),"),
      wide.replace("_ => return 3,","_ => return 2147483648,"),
      wide.replace("BIG: u128","BIG: u64"),
      wide.replace("black_box(BIG)","black_box(val)"),
      wide.replace("let val =","let black_box = 0_u128; let val ="),
      wide.replace("64 => ()","64 => other()"),
    ])await expect(render(dir,bad,"arm64",library)).rejects.toThrow();
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);
