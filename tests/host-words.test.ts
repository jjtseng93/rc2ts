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
import {buildProbe} from "./native-audit";

const upstream=(file:string)=>readFileSync(join(import.meta.dir,"../compiler/rustc_codegen_gcc/tests/run",file+".rs"),"utf8");
const atomic=upstream("atomic_extremum"),shift=upstream("transmuted_unsigned_shift"),pointer=upstream("ptr_to_int_div");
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

for(const [name,rs] of [["atomics",atomic],["integer widths",shift],["address bits",pointer],["aliases",aliases]]){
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
          expect(ts).toContain("value >> black_box($shift)");
          expect(ts).toContain("0x8000_0000_0000_0000_0000_0000_0000_0001n");
        }
        if(rs===pointer)expect(ts).toContain("transmute<$const<void>, isize>(pointer, isize)");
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
