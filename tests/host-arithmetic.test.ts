import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {i32,i64,i128,u32,u64,u128,Integer,assert_int_eq,shift,narrow} from "../src/host-api";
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

test("fixed-width arithmetic checks overflow and division independently of JS number precision",()=>{
  for(const t of [i32,i64,i128,u32,u64,u128]){
    const bits=BigInt(t.BITS),max=new Integer(t,t.MAX),min=new Integer(t,t.MIN);
    expect(max.checked_add(1n)).toBeNull();
    expect(max.saturating_add(1n)).toBe(t.MAX);
    expect(max.overflowing_add(1n)).toEqual([t.MIN,true]);
    expect(max.wrapping_add(1n)).toBe(t.MIN);
    expect(min.checked_sub(1n)).toBeNull();
    expect(min.saturating_sub(1n)).toBe(t.MIN);
    expect(min.overflowing_sub(1n)).toEqual([t.MAX,true]);
    expect(min.wrapping_sub(1n)).toBe(t.MAX);
    expect(max.checked_mul(2n)).toBeNull();
    expect(max.saturating_mul(2n)).toBe(t.MAX);
    expect(max.overflowing_mul(2n)).toEqual([t.signed?-2n:t.MAX-1n,true]);
    expect(max.wrapping_mul(2n)).toBe(t.signed?-2n:t.MAX-1n);
    expect(max.checked_div(0n)).toBeNull();
    expect(()=>min.wrapping_div(0n)).toThrow();
    expect(()=>min.saturating_div(0n)).toThrow();
    expect(()=>min.overflowing_div(0n)).toThrow();
    if(t.signed){
      expect(min.checked_div(-1n)).toBeNull();
      expect(min.wrapping_div(-1n)).toBe(t.MIN);
      expect(min.saturating_div(-1n)).toBe(t.MAX);
      expect(min.overflowing_div(-1n)).toEqual([t.MIN,true]);
      expect(new Integer(t,-7n).checked_div(2n)).toBe(-3n);
    }
    expect(max.checked_shl(bits)).toBeNull();
    expect(max.checked_shr(bits)).toBeNull();
    expect(max.wrapping_shl(bits+1n)).toBe(t.signed?-2n:t.MAX-1n);
    expect(min.wrapping_shr(bits+1n)).toBe(t.MIN>>1n);
    expect(()=>max.checked_shl(-1n)).toThrow();
    expect(()=>shift(t,bits)).toThrow();
    expect(()=>shift(t,-1n)).toThrow();
    expect(narrow(t,t.MAX+1n)).toBe(t.MIN);
    expect(()=>new Integer(t,t.MIN-1n)).toThrow();
    expect(()=>assert_int_eq(t,[t.MIN,true],[t.MIN,false])).toThrow();
  }
});

test("nested expression macros execute at all six widths on arm64 and x64 configurations",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-arith-"));
  try{
    const root=join(import.meta.dir,"../compiler"),{targets}=sourceOptions(["--compiler-targets"]);
    const file=join(root,"rustc_codegen_gcc/tests/run/int.rs"),source=readFileSync(file,"utf8");
    let previous:string|undefined;
    for(const arch of ["arm64","x64"]){
      const out=join(dir,arch),cfg=hostCfg(arch);
      const index=moduleIndex(root,out,cfg,undefined,"../rust/library",undefined,undefined,undefined,undefined,targets);
      const target=index.target(file),resolver=index.resolver(file,target,()=>undefined,true);
      const ts=translate(source,target,resolver);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      expect(ts).toContain("VAL1.checked_div(");
      expect(ts).toContain("VAL1.wrapping_div(");
      expect(ts).toContain("VAL1.overflowing_div(");
      expect(ts).toContain("VAL1.saturating_div(");
      expect(ts).toContain("which(black_box(O.A(Inner.H255)))");
      if(previous)expect(ts).toBe(previous);
      previous=ts;
      await Bun.write(target,ts);
      await index.writePaths(new Map([[file,ts]]));
      execute(dir,target,out);
      // Instrument one source operand independently of the check helper.
      const seen=ts.replace("function main() {","let calls=0; function main() {")
        .replace("2220326408n","(++calls,2220326408n)")+"\nif(calls!==2)throw Error(String(calls));";
      await Bun.write(target,seen);
      expect(Bun.spawnSync([process.execPath,target],{cwd:out}).exitCode).toBe(0);
      const render=(text:string)=>wordProgram(configuredItems(rustTokens(text,"docs"),cfg).tokens,resolver.recordIndex!,cfg);
      for(const [a,b] of [
        ["$expr, EXPECTED","EXPECTED, EXPECTED"],["u32, (2220326408","i32, (2220326408"],
        ["VAL1.checked_div","VAL1.wrapping_div"],["VAL1.wrapping_div","VAL1.saturating_pow"],
        ["check_ops64!();","check_ops128!();"],["14162_u32","4294967296_u32"],
        ["14162_u32","14162_i32"],["O::B => \"b\",",""],["O::A(_)","O::A(x)"],
        ["H255 = 255","H255 = 256"],["Inner::H255","Inner::Missing"],["Inner::H255","O::C"],
        ["repr(u8)","repr(C)"],["std::hint::black_box","other::hint::black_box"],
      ]){
        expect(source).toContain(a);
        expect(render(source.replace(a,b)),b).toBeUndefined();
      }
      const renamed=render(source.replaceAll("VAL1","首項").replaceAll("check_ops","運算").replaceAll("Inner","選項"));
      expect(renamed).toContain("首項.checked_div(");
      expect(renamed).toContain("運算64(");
      expect(renamed).toContain("O.A(選項.H255)");
      for(const [a,b] of [["2220326408_u32","4294967295_u32"],["H255))), \"a\"","H255))), \"wrong\""]]){
        expect(source).toContain(a);
        await Bun.write(target,render(source.replace(a,b))!);
        expect(Bun.spawnSync([process.execPath,target],{cwd:out}).exitCode).not.toBe(0);
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);
