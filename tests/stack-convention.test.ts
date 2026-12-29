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
import {NonZeroU32,unreachable} from "../src/compat";

const root=join(import.meta.dir,".."),compiler=join(root,"compiler"),output=join(root,"output");
const base="rustc_target/src/callconv/";
const read=(f:string)=>readFileSync(f,"utf8");

test("shared and alternate floating stack policies resolve the source sibling",()=>{
  const work=mkdtempSync(join(tmpdir(),"rc2ts-x87-"));
  try{
    const flags=flagSource(join(work,"flags"));
    for(const arch of ["arm64","x64"]){
      const db=moduleIndex(compiler,work,hostCfg(arch),undefined,undefined,[flags]);
      const built=new Map<string,string>();
      for(const part of ["x86","x86_win32"]){
        const id=base+part;
        const file=join(compiler,id+".rs"),to=db.target(file),source=read(file);
        const render=(s:string)=>translate(s,to,db.resolver(file,to,p=>built.get(p),true));
        const ts=render(source);
        built.set(file,ts);
        expect(read(join(output,id+".ts"))).toEndWith(ts);
        expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
        if(arch!=="arm64")continue;
        const name=part==="x86"?"X86CallConv":"X86Win32CallConv";
        expect(render(source.replaceAll(name,"呼叫規約"))).toContain("class 呼叫規約");
        const guards=part==="x86"?[
          ["is_single_fp_element","非浮點"],
          ["X86Call::Vectorcall","X86Call::Fastcall"],
          ["NonZeroU32::new","NonZeroU32::new_unchecked"],
          ["pass_via_x87_floating_point_stack = true","pass_via_x87_floating_point_stack = false"]
        ]:[["Vectorcall => 6","Vectorcall => 8"],["X86InRegs, X86Options","X86Options"]];
        for(const [before,after] of guards){
          expect(source).toContain(before);
          expect(()=>render(source.replace(before,after))).toThrow();
        }
      }
    }
  }finally{rmSync(work,{recursive:true,force:true});}
},180_000);

test("nonzero u32 range and unreachable formatting",()=>{
  expect(NonZeroU32.new(0)).toBeNull();
  expect(NonZeroU32.new(0xffff_ffff)?.get()).toBe(0xffff_ffff);
  for(const n of [-1,1.1,NaN,Infinity,0x1_0000_0000])expect(()=>NonZeroU32.new(n)).toThrow();
  expect(()=>unreachable()).toThrow("internal error: entered unreachable code");
  expect(()=>unreachable("🦀")).toThrow("internal error: entered unreachable code: 🦀");
});

test("mixed conventions, float stack, registers, ABI flags and coverage",()=>{
  const work=mkdtempSync(join(tmpdir(),"rc2ts-xmm-"));
  try{
    for(const id of ["index","x86","x86_win32"])expect(auditProbe(work,join(output,base+id+".ts")).causes).toBe(0);
    const caller=join(import.meta.dir,"stack-convention-aot.ts"),native=buildProbe(work,caller);
    expect(native.causes,native.log).toBe(0);
    const jit=Bun.spawnSync([process.execPath,caller]),run=Bun.spawnSync([native.probe]);
    expect(jit.exitCode,jit.stderr.toString()).toBe(0);
    expect(run.exitCode,run.stderr.toString()).toBe(0);
    expect(run.stdout.toString()).toBe(jit.stdout.toString());
    expect(jit.stdout.toString().trim().split("\n")).toEqual([
      "pass 32n","inreg 1n 64","x87 true","reg Integer 4n","xmm 5",
      "cover true","attrs 128","cover true","attrs 128","cover true","attrs 128","cover false","attrs 0",
      "regparm 2n true","reg Integer 4n","indirect","reg vector 4n",
      "Error: internal error: entered unreachable code: x86 shouldn't be passing arguments by Pair",
      "arrays true true",
    ]);
  }finally{rmSync(work,{recursive:true,force:true});}
},240_000);
