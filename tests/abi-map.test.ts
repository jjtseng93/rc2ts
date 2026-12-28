import {flagSources,implFlagRules} from "./bitflags-fixture";
import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {similarity} from "../src/similarity";
import {sourceOptions} from "../src/source-options";
import {translate} from "../src/translate";
import {auditProbe,buildProbe} from "./native-audit";
import {AbiMap} from "../output/rustc_target/src/spec/abi_map";
import {ExternAbi as Abi} from "../output/rustc_target/src/spec/abi_map.api";
import {target as win} from "../output/rustc_target/src/spec/targets/i686_pc_windows_msvc";
import {target as win64} from "../output/rustc_target/src/spec/targets/x86_64_pc_windows_msvc";
import {target as linux} from "../output/rustc_target/src/spec/targets/x86_64_unknown_linux_gnu";
import {target as apple} from "../output/rustc_target/src/spec/targets/aarch64_apple_darwin";
import {target as thumb} from "../output/rustc_target/src/spec/targets/thumbv8m_main_none_eabi";
import {target as vex} from "../output/rustc_target/src/spec/targets/thumbv7a_vex_v5";
import {target as web} from "../output/rustc_target/src/spec/targets/wasm32_unknown_unknown";
import {target as gpu} from "../output/rustc_target/src/spec/targets/amdgcn_amd_amdhsa";
import {target as nv} from "../output/rustc_target/src/spec/targets/nvptx64_nvidia_cuda";
import {target as avr} from "../output/rustc_target/src/spec/targets/avr_none";
import {target as riscv} from "../output/rustc_target/src/spec/targets/riscv32i_unknown_none_elf";
import {target as msp} from "../output/rustc_target/src/spec/targets/msp430_none_elf";
import {ArmCall,CanonAbi as C,InterruptKind,X86Call} from "../output/rustc_abi/src/canon_abi";
import {ExternAbi} from "../output/rustc_abi/src/extern_abi.lookup";

const root=join(import.meta.dir,".."),compiler=join(root,"compiler"),output=join(root,"output");
const id="rustc_target/src/spec/abi_map",file=join(compiler,id+".rs"),target=join(output,id+".ts");
const read=(f:string)=>readFileSync(f,"utf8"),source=read(file);

test("retranslate target ABI patterns across both host architectures",async()=>{
  const work=mkdtempSync(join(tmpdir(),"rc2ts-abis-"));
  try{
    const {targets}=sourceOptions(["--compiler-targets"]);
    const flags=join(work,"flags");
    const rules=implFlagRules.replace("bits: u8","bits: u16")
      .replace("impl_bits!(u8,i8,);","impl_bits!(u8,i8,);impl_bits!(u16,i16,);");
    for(const [key,s] of Object.entries(flagSources))await Bun.write(join(flags,key),key.endsWith(".rs")?rules:s);
    for(const arch of ["arm64","x64"]){
      const db=moduleIndex(compiler,work,hostCfg(arch),new Map(),"../rust/library",[flags],undefined,undefined,undefined,targets);
      const to=db.target(file);
      const render=(s:string)=>translate(s,to,db.resolver(file,to,f=>{
        if(!f.endsWith(".rs"))return;
        const path=join(output,f.slice(compiler.length,-3)+".ts");
        return Bun.file(path).size?read(path):undefined;
      },true));
      const ts=render(source);
      expect(read(target)).toEndWith(ts);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      expect(render(source.replaceAll("has_c_varargs","variadic").replaceAll("thumbv8m","前綴🐈"))).toContain('startsWith("前綴🐈")');
      if(arch==="x64")continue;
      for(const [a,b] of [["Arch::X86 ","Arch::Missing "],["X86Call::Win64","ArmCall::Aapcs"],
          ["ExternAbi::C { .. }","ExternAbi::C"],["ExternAbi::C { .. }","ExternAbi::System { .. }"],
          ["!has_c_varargs","!unknown_call()"],["ArmVer::ThumbV8M","ArmVer::Unknown"],
          ["AbiMapping::Direct(canon_abi)","AbiMapping::Invalid"],["os == OsKind::Windows","os != OsKind::Windows"]]){
        expect(source).toContain(a);
        expect(()=>render(source.replace(a,b)),a).toThrow();
      }
    }
  }finally{rmSync(work,{recursive:true,force:true});}
},150_000);

test("direct, deprecated and invalid results, nested architecture and OS conditions",()=>{
  const w=AbiMap.from_target(win()),x=AbiMap.from_target(win64()),l=AbiMap.from_target(linux());
  const a=AbiMap.from_target(thumb()),v=AbiMap.from_target(vex()),m=AbiMap.from_target(apple());
  expect(w.canonize_abi(Abi.System,false).unwrap()).toEqual(C.X86(X86Call.Stdcall));
  expect(w.canonize_abi(Abi.System,true).unwrap()).toBe(C.C);
  expect(w.canonize_abi(Abi.RustCold,false).unwrap()).toBe(C.Rust);
  expect(l.canonize_abi(Abi.RustCold,false).unwrap()).toBe(C.RustCold);
  expect(x.canonize_abi(Abi.Fastcall,false).tag).toBe(1);
  expect(l.canonize_abi(Abi.Fastcall,false).is_mapped()).toBeFalse();
  expect(x.canonize_abi(Abi.EfiApi,false).unwrap()).toEqual(C.X86(X86Call.Win64));
  expect(l.canonize_abi(Abi.Swift,false).into_option()).toBeNull();
  expect(m.canonize_abi(Abi.Swift,false).unwrap()).toBe(C.Swift);
  expect(v.canonize_abi(Abi.System,false).unwrap()).toEqual(C.Arm(ArmCall.Aapcs));
  expect(a.canonize_abi(Abi.CmseNonSecureEntry,false).unwrap()).toEqual(C.Arm(ArmCall.CCmseNonSecureEntry));
  expect(v.canonize_abi(Abi.CmseNonSecureCall,false).is_mapped()).toBeFalse();
  expect(()=>l.canonize_abi(Abi.RustInvalid,false).unwrap()).toThrow();
  expect(AbiMap.from_target(web()).canonize_abi(Abi.Custom,false).is_mapped()).toBeFalse();
  expect(AbiMap.from_target(gpu()).canonize_abi(Abi.GpuKernel,false).unwrap()).toBe(C.GpuKernel);
  expect(AbiMap.from_target(gpu()).canonize_abi(Abi.PtxKernel,false).into_option()).toBeNull();
  expect(AbiMap.from_target(nv()).canonize_abi(Abi.PtxKernel,false).unwrap()).toBe(C.GpuKernel);
  expect(AbiMap.from_target(avr()).canonize_abi(Abi.AvrInterrupt,false).unwrap()).toEqual(C.Interrupt(InterruptKind.Avr));
  expect(AbiMap.from_target(msp()).canonize_abi(Abi.Msp430Interrupt,false).unwrap()).toEqual(C.Interrupt(InterruptKind.Msp430));
  expect(AbiMap.from_target(riscv()).canonize_abi(Abi.RiscvInterruptS,false).unwrap()).toEqual(C.Interrupt(InterruptKind.RiscvSupervisor));
  for(const i of [-1,1.5,30,32])expect(()=>w.canonize_abi(i,false)).toThrow();
  for(const value of ExternAbi.ALL_VARIANTS){
    const id=Abi[value.row[0]];
    expect(w.canonize_abi(id,false).is_mapped()).toBe(w.canonize_abi(id,false).tag!==2);
  }
  if(false){
    // @ts-expect-error canonical calling conventions are not external ABI tags
    w.canonize_abi(C.X86(X86Call.Stdcall),false);
    // @ts-expect-error the target must supply the complete options record
    AbiMap.from_target({arch:3,llvm_target:""});
  }
});

test("three target constructors and the full external lookup table run in JIT and native Bun",()=>{
  const work=mkdtempSync(join(tmpdir(),"rc2ts-abi-aot-"));
  try{
    for(const entry of [target,join(output,id+".api.ts")])expect(auditProbe(work,entry).causes).toBe(0);
    const caller=join(import.meta.dir,"abi-map-aot.ts"),native=buildProbe(work,caller);
    expect(native.causes,native.log).toBe(0);
    const jit=Bun.spawnSync([process.execPath,caller]),run=Bun.spawnSync([native.probe]);
    expect(jit.exitCode,jit.stderr.toString()).toBe(0);
    expect(run.exitCode,run.stderr.toString()).toBe(0);
    expect(run.stdout.toString()).toBe(jit.stdout.toString());
    expect(jit.stdout.toString()).toStartWith("stdcall\ninvalid\nC\nC\ninvalid\ninvalid\nx86-interrupt\n");
    expect(jit.stdout.toString().trim().split("\n")).toHaveLength(21+ExternAbi.ALL_VARIANTS.length);
  }finally{rmSync(work,{recursive:true,force:true});}
},120_000);
