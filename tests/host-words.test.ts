import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {configuredItems,hostCfg,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {wordProgram} from "../src/host-word-program";
import {AtomicI8,AtomicU32,AtomicUsize,NonZero,SeqCst,isize,transmute} from "../src/host-words";
import {box,f32,f64,floatCast} from "../src/host-floats";
import {i16,i64,u64,i128,u128} from "../src/host-words";
import {buildProbe} from "./native-audit";

const upstream=(file:string)=>readFileSync(join(import.meta.dir,"../compiler/rustc_codegen_gcc/tests/run",file+".rs"),"utf8");
const atomic=upstream("atomic_extremum"),shift=upstream("transmuted_unsigned_shift"),pointer=upstream("ptr_to_int_div");
const floats=upstream("float");
const aliases=`use core::hint::black_box as opaque;
use std::sync::atomic::{AtomicU16 as Store, AtomicU32 as Wide, Ordering::SeqCst as Order};

macro_rules! verify_bounds {
    ($store:ident, $type_id:ident) => {{
        let counter = $store::new(1);
        assert_eq!(counter.fetch_max(opaque($type_id::MAX), Order), 1);
        assert_eq!(counter.fetch_min(opaque(7), Order), $type_id::MAX);
        assert_eq!(counter.load(Order), 7);
    }};
}

fn main() {
    // 確認各別位寬 🦀
    verify_bounds!(Store, u16);
    verify_bounds!(Wide, u32);
}`;

async function program(dir:string,source:string,arch:string){
  const root=join(dir,"input"),out=join(dir,"out"),file=join(root,"program.rs");
  await Bun.write(file,source);
  const cfg=hostCfg(arch);
  const index=moduleIndex(root,out,cfg,new Map(),undefined,[],new Map(),new Map(),new Map(),{roots:["program.rs"]});
  const target=index.target(file),resolver=index.resolver(file,target,()=>undefined,true);
  return {file,out,index,cfg,target,resolver};
}

for(const [name,rs] of [["atomics",atomic],["integer widths",shift],["address bits",pointer],["aliases",aliases],["float casts",floats]]){
  test("integer operations preserve Rust values and calls in JIT and AOT, "+name,async()=>{
    const dir=mkdtempSync(join(tmpdir(),"rc2ts-words-"));
    try{
      let previous:string|undefined;
      for(const arch of ["arm64","x64"]){
        const {file,out,index,target,resolver}=await program(dir,rs,arch);
        const ts=translate(rs,target,resolver);
        expect(similarity(rs,ts)).toBeGreaterThanOrEqual(.6);
        if(previous)expect(ts).toBe(previous);
        previous=ts;
        if(rs===atomic){
          expect(ts.match(/function check_unsigned\(/g)).toHaveLength(1);
          expect(ts).toContain("check_unsigned(AtomicU64, u64)");
          expect(ts).toContain("value.fetch_min(black_box(-1n), SeqCst)");
        }
        if(rs===shift){
          expect(ts).toContain("value >> BigInt(black_box($shift))");
          expect(ts).toContain("0x8000_0000_0000_0000_0000_0000_0000_0001n");
        }
        if(rs===pointer)expect(ts).toContain("transmute<$const<void>, isize>(pointer, isize)");
        if(rs===floats){
          expect(ts).toContain("box as black_box");
          expect(ts).toContain("black_box(Math.fround(0.0)).as(i32)");
          expect(ts).toContain("black_box(f64.NAN).as(i64)");
          expect(ts.match(/\$expr\(\)/g)).toHaveLength(2);
        }
        if(rs===aliases){
          expect(ts).toContain("AtomicU16 as Store");
          expect(ts).toContain("SeqCst as Order");
          expect(ts).toContain("確認各別位寬 🦀");
        }
        await Bun.write(target,ts);
        await index.writePaths(new Map([[file,ts]]));
        const {probe,causes,log}=buildProbe(dir,target,join(out,"tsconfig.json"));
        expect(causes,log).toBe(0);
        for(const cmd of [[process.execPath,target],[probe]]){
          const result=Bun.spawnSync(cmd,{cwd:dir,env:{PATH:dir,HOME:dir,TMPDIR:dir}});
          expect(result.exitCode,result.stderr.toString()).toBe(0);
          expect(result.stdout.toString()).toBe("");
        }
      }
    }finally{rmSync(dir,{recursive:true,force:true});}
  },60_000);
}

test("numeric macros reject unsupported, mistyped and shadowed operands",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-word-checks-"));
  try{
    for(const rs of [
      atomic.replace("AtomicI8, i8","AtomicI8, i16"),
      atomic.replace("value.fetch_max","value.fetch_unknown"),
      aliases.replace("opaque(7)","opaque(65536)"),
      aliases.replace("core::hint::black_box","std::hint::something_else"),
      aliases.replace("Ordering::SeqCst","Ordering::Release"),
      aliases.replace("let counter","let opaque"),
      aliases.replace("let counter =","let extra = 1; let extra = 2; let counter ="),
      shift.replace("0x82, 4","0x182, 4"),
      shift.replace("0x82, 4","0x82, 8"),
      shift.replace("0x82, 4","opaque(0x82), 4"),
      shift.replace("0x82, 4","0x82u16, 4"),
      shift.replace("let value: $ty","let value: u16"),
      pointer.replace("unsafe { transmute::<*const (), usize>(pointer) }","transmute::<*const (), usize>(pointer)"),
      pointer.replace("(), isize>","(), i8>"),
      pointer.replace("*const ();","*mut ();"),
      pointer.replace("black_box(2)","black_box(0)"),
      pointer+"fn extra() {}",
      floats.replace("::hint::black_box","::hint::another"),
      floats.replace("0.0f32","some_call()"),
      floats.replace("0.0f32","0.1f32"),
      floats.replace("0.0f32","0.0"),
      floats.replace("as i32","as u32"),
      floats.replace("f32::NAN","f32::UNSUPPORTED"),
      floats.replace("black_box;","black_box as Math;").replaceAll("black_box(","Math("),
      floats.replace("const EXPECTED","const check"),
    ]){
      const {cfg,resolver}=await program(dir,rs,"arm64");
      const tokens=configuredItems(rustTokens(rs),cfg).tokens;
      expect(wordProgram(tokens,resolver.recordIndex!,cfg)).toBeUndefined();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

test("word storage and NonZero preserve signed and unsigned boundaries",()=>{
  const small=AtomicI8.new(-128n);
  expect(small.fetch_max(-1n,SeqCst)).toBe(-128n);
  expect(small.load(SeqCst)).toBe(-1n);
  expect(()=>small.fetch_min(-129n,SeqCst)).toThrow(RangeError);
  expect(AtomicU32.new(0xffff_ffffn).load(SeqCst)).toBe(0xffff_ffffn);
  expect(()=>AtomicU32.new(0x10000_0000n)).toThrow(RangeError);
  const all=AtomicUsize.new(0xffff_ffff_ffff_ffffn).load(SeqCst);
  expect(transmute(all,isize)).toBe(-1n);
  expect(NonZero.new(0n,128)).toBeNull();
  expect(NonZero.new(1n<<127n,128)).toBe(1n<<127n);
  expect(()=>NonZero.new(1n<<128n,128)).toThrow(RangeError);
});

test("numeric assertions and Option unwrap still fail in the translated program",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-word-runtime-"));
  try{
    for(const [rs,diagnostic] of [
      [floats.replace("assert_eq!($expr, EXPECTED);","assert_eq!($expr, EXPECTED); assert_eq!(EXPECTED, 1);"),"assertion failed"],
      [aliases.replace("counter.load(Order), 7","counter.load(Order), 8"),"assertion failed"],
      [shift.replace("0x82, 4","0x00, 4"),"called Option::unwrap()"],
    ]){
      const {file,out,index,target,resolver}=await program(dir,rs,"arm64");
      const ts=translate(rs,target,resolver);
      expect(similarity(rs,ts)).toBeGreaterThanOrEqual(.6);
      await Bun.write(target,ts);
      await index.writePaths(new Map([[file,ts]]));
      const {probe,causes,log}=buildProbe(dir,target,join(out,"tsconfig.json"));
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,target],[probe]]){
        const result=Bun.spawnSync(cmd,{cwd:dir,env:{PATH:dir,HOME:dir,TMPDIR:dir}});
        expect(result.exitCode).not.toBe(0);
        expect(result.stderr.toString()).toContain(diagnostic);
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

test("float casts saturate at exact integer bounds and truncate towards zero",()=>{
  expect(f32.MAX).toBe(Math.fround(3.4028234663852886e38));
  expect(f32.MIN).toBe(-f32.MAX);
  for(const word of [i16,i64,u64,i128,u128]){
    expect(floatCast(f32.NAN,word)).toBe(0n);
    expect(floatCast(f64.INFINITY,word)).toBe(word.MAX);
    expect(floatCast(f64.NEG_INFINITY,word)).toBe(word.MIN);
    expect(floatCast(f64.MAX,word)).toBe(word.MAX);
    expect(floatCast(f64.MIN,word)).toBe(word.MIN);
    expect(floatCast(-15.99,word)).toBe(word.signed?-15n:0n);
    expect(floatCast(15.99,word)).toBe(15n);
  }
  expect(floatCast(2**64,u64)).toBe((1n<<64n)-1n);
  expect(floatCast(f32.MAX,u128)).toBe((1n<<128n)-(1n<<104n));
  const read=box(-32768.75).as(i16);
  expect(read()).toBe(-32768n);
  expect(read()).toBe(-32768n);
});

test("linking different black_box inputs keeps dynamic shifts in the bigint domain",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-mixed-words-"));
  try{
    const root=join(dir,"src"),out=join(dir,"out");
    const names=["atomic_extremum","compare_bytes_signed_len","float","nonzero_div_ceil","ptr_to_int_div","transmuted_unsigned_shift"];
    const roots=names.map(name=>name+".rs");
    for(const name of names)await Bun.write(join(root,name+".rs"),upstream(name));
    const index=moduleIndex(root,out,hostCfg(),new Map(),undefined,[],new Map(),new Map(),new Map(),{roots});
    const output=new Map<string,string>();
    for(const name of names){
      const file=join(root,name+".rs"),target=index.target(file);
      const source=upstream(name),ts=translate(source,target,index.resolver(file,target,()=>undefined,true));
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      output.set(file,ts);
      await Bun.write(target,ts);
    }
    await index.writePaths(output);
    const target=join(out,"mixed.ts");
    await Bun.write(target,[
      "import "+JSON.stringify(join(import.meta.dir,"host-black-box-aot.ts"))+";",
      ...names.map(name=>'import "./'+name+'.ts";'),
    ].join("\n"));
    const {causes,probe,log}=buildProbe(dir,target,join(out,"tsconfig.json"));
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,target],[probe]]){
      const run=Bun.spawnSync(cmd,{cwd:out});
      expect(run.exitCode,run.stderr.toString()).toBe(0);
      expect(run.stdout.toString()).toBe("");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);
