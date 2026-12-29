import {test,expect} from "bun:test";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {mkdtempSync,rmSync} from "node:fs";
import {buildProbe} from "./native-audit";
import {verifyPass} from "./patch-pass-fixture";
import {flagSources,implFlagRules} from "./bitflags-fixture";
import {PanicStrategy as P} from "../output/rustc_mir_transform/src/ffi_unwind_calls.api";
import {Exit} from "./unwind-aot";
import {QueryContext,proc,query} from "./ffi-unwind-aot";

test("query registration and MIR inspection are translated on both targets",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-unwind-check-")),flags=join(dir,"flags");
  try{
    const rules=implFlagRules.replace("bits: u8","bits: u16")
      .replace("impl_bits!(u8,i8,);","impl_bits!(u8,i8,);impl_bits!(u16,i16,);");
    for(const [key,s] of Object.entries(flagSources))await Bun.write(join(flags,key),key.endsWith(".rs")?rules:s);
    await verifyPass("ffi_unwind_calls",(source,gen)=>{
      expect(gen(source.replaceAll("tainted","洩漏"))).toContain("let 洩漏=false");
      expect(gen(source.replace("fn provide(","fn install("))).toContain("function install(");
      for(const bad of [source.replace("if !tcx.is_foreign_item","if tcx.is_foreign_item"),
        source.replace("InlineAsmOptions::MAY_UNWIND","InlineAsmOptions::NORETURN"),
        source.replace("fn_def_id.is_some()","fn_def_id.is_none()"),
        source.replace("required_panic_strategy, ..","..")])expect(()=>gen(bad)).toThrow();
    },"../rust/library",[flags]);
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);

test("foreign calls select a required runtime and retain both diagnostic fields",()=>{
  const cx=query();
  expect(cx.lints.map(d=>[d.tag,d.tag==="FfiUnwindCall"&&d.foreign])).toEqual([
    ["AsmUnwindCall",false],["FfiUnwindCall",false],["FfiUnwindCall",true],
  ]);
  const cfg=new QueryContext();
  cfg.add(new Exit("Call",undefined,proc("C-unwind")));
  expect(cfg.required()).toBeNull();
  cfg.foreign=true;cfg.never.bits=2;
  expect(cfg.required()).toBeNull();
  cfg.never.bits=0;cfg.intrinsic=true;
  expect(cfg.required()).toBeNull();
  cfg.intrinsic=false;
  for(const tag of ["Closure","CoroutineClosure","Coroutine","FnDef"]){
    cfg.proc=proc("Rust",tag);
    expect(cfg.required()).toBe(P.Unwind);
  }
  cfg.proc=proc("C");
  expect(cfg.required()).toBeNull();
  cfg.proc=proc("Rust","Error");
  expect(cfg.required()).toBeNull();
  cfg.proc=proc("Rust","Other");cfg.fnLike=false;
  expect(cfg.required()).toBeNull();
  cfg.fnLike=true;
  expect(()=>cfg.required()).toThrow("unexpected body ty: fn(Other)");
  const prev=cfg.checked;
  cfg.runtime=true;
  expect(cfg.required()).toBe(P.Unwind);
  cfg.runtime=false;
  for(const p of [P.Abort,P.ImmediateAbort]){
    cfg.panic=p;
    expect(cfg.required()).toBe(p);
  }
  expect(cfg.checked).toBe(prev);
  expect(cfg.borrows).toBe(0);
});

test("a borrowed MIR body is released if a callee or source scope is invalid",()=>{
  const cx=new QueryContext();
  cx.add(new Exit("Call",undefined,proc("C-unwind","🦀")));
  expect(()=>cx.required()).toThrow("invalid callee of type fn(🦀)");
  expect(cx.borrows).toBe(0);
  const edge=new Exit("InlineAsm",undefined,undefined,256);
  edge.source_info.scope=9;
  cx.blocks.length=0;cx.add(edge);
  expect(()=>cx.required()).toThrow("scope");
  expect(cx.borrows).toBe(0);
});

test("both registered queries and the MIR passes run together in JIT and Native",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-unwind-query-"));
  try{
    for(const f of ["../output/rustc_mir_transform/src/ffi_unwind_calls.ts","ffi-unwind-aot.ts","mixed-unwind-aot.ts"]){
      const file=join(import.meta.dir,f),native=buildProbe(dir,file);
      expect(native.causes,native.log).toBe(0);
      for(const cmd of [[process.execPath,file],[native.probe]]){
        const result=Bun.spawnSync(cmd,{cwd:dir});
        expect(result.exitCode,result.stderr.toString()).toBe(0);
        if(f==="mixed-unwind-aot.ts")expect(result.stdout.toString()).toEndWith("Return 9 123\nmixed unwind ok\n");
        else expect(result.stdout.toString()).toBe(f==="ffi-unwind-aot.ts"?
          "call to inline assembly that may unwind\ncall to function pointer with FFI-unwind ABI\ncall to foreign function with FFI-unwind ABI\n":"");
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);
