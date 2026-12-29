import {flagSources,implFlagRules} from "./bitflags-fixture";
import {test,expect} from "bun:test";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {mkdtempSync,rmSync} from "node:fs";
import {buildProbe} from "./native-audit";
import {verifyPass} from "./patch-pass-fixture";
import {onSpan,onSpanTransition} from "../src/host-spans";
import {Context,Procedure,Exit,abi,can,run} from "./unwind-aot";
import {ExternAbi,PanicStrategy as P} from "../output/rustc_middle/src/ty/layout.unwind";
import {AbortUnwindingCalls} from "../output/rustc_mir_transform/src/abort_unwinding_calls";
import {BasicBlock} from "../output/rustc_mir_transform/src/simplify.imports";

test("abort policy, cleanup and terminator replacement use the upstream methods",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-abort-")),flags=join(dir,"flags");
  try{
    const rules=implFlagRules.replace("bits: u8","bits: u16")
      .replace("impl_bits!(u8,i8,);","impl_bits!(u8,i8,);impl_bits!(u16,i16,);");
    for(const [key,s] of Object.entries(flagSources))await Bun.write(join(flags,key),key.endsWith(".rs")?rules:s);
    await verifyPass("abort_unwinding_calls",(source,gen)=>{
      expect(gen(source.replaceAll("AbortUnwindingCalls","GuardUnwindingEdges"))).toContain("class GuardUnwindingEdges");
      expect(gen(source.replaceAll("body_can_unwind","outer_may_unwind"))).toContain("let outer_may_unwind");
      for(const bad of [source.replace("== PanicStrategy::Abort","!= PanicStrategy::Abort"),
        source.replace("UnwindTerminateReason::Abi","UnwindTerminateReason::InCleanup"),
        source.replace("remove_dead_blocks(body)","remove_nops(body)")])expect(()=>gen(bad)).toThrow();
    },"../rust/library",[flags]);
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);

test("all ABI rows, optional callee restrictions, trace scope and malformed body errors",()=>{
  const proc=new Procedure(abi("Rust")),cx=new Context(proc);
  for(const strategy of [P.Unwind,P.Abort,P.ImmediateAbort]){
    cx.panic=strategy;cx.foreign=true;
    for(const a of ExternAbi.ALL_VARIANTS){
      const r=a.row;
      const expected=r.length===3?r[1].unwind:
        ["Rust","RustCall","RustCold","RustPreserveNone","RustTail"].includes(r[0])&&strategy===P.Unwind;
      expect(can(cx,a),a.as_str()).toBe(expected);
    }
  }
  cx.panic=P.Abort;
  expect(can(cx,abi("C-unwind"))).toBe(true);
  cx.foreign=false;
  expect(can(cx,abi("C-unwind"))).toBe(false);
  cx.panic=P.Unwind;cx.glue=true;cx.drop=P.Abort;
  expect(can(cx,abi("Rust"))).toBe(false);
  cx.glue=false;
  expect(can(cx,abi("Rust"))).toBe(true);
  cx.never.bits=2;
  const log:string[]=[];
  const stop=onSpan(e=>log.push(e.field)),done=onSpanTransition((name,phase)=>log.push(name+" "+phase));
  try{expect(can(cx,abi("Rust"))).toBe(false);}finally{stop();done();}
  expect(log).toEqual(["fn_def_id","abi","fn_can_unwind enter","fn_can_unwind exit"]);
  proc.tag="Other";
  expect(()=>run(cx,new Exit("Call"))).toThrow("unexpected body ty: fn(Other)");
  proc.tag="FnDef";
  try{
    run(cx,new Exit("Call",undefined,new Procedure(abi("Rust"),"Other")));
    throw Error("expected invalid callee");
  }catch(e){expect(e).toMatchObject({message:"invalid callee of type fn(Other)",cause:31n});}
});

test("aborting targets, cleanup entries, implicit aborts and dead-block compaction",()=>{
  const pass=new AbortUnwindingCalls();
  expect(pass.name()).toBe("AbortUnwindingCalls");
  const cx=new Context(new Procedure(abi("C")));
  for(const tag of ["Call","Drop","Assert","FalseUnwind"]){
    const actual=run(cx,new Exit(tag));
    expect(actual.action.tag).toBe("Terminate");
    expect(actual.len).toBe(2);
  }
  expect(run(cx,new Exit("InlineAsm",undefined,undefined,256)).action.tag).toBe("Terminate");
  expect(run(cx,new Exit("InlineAsm")).action.tag).toBe("Unreachable");
  cx.panic=P.Abort;cx.foreign=true;cx.wasm=true;
  const call=()=>new Exit("Call",{tag:"Cleanup",data:BasicBlock.new(2)},new Procedure(abi("C-unwind")));
  expect(run(cx,call())).toEqual({len:2,last:"Unreachable",action:{tag:"Unreachable"}});
  cx.exceptions=true;
  expect(run(cx,call())).toEqual({len:3,last:"UnwindTerminate",action:{tag:"Cleanup",data:BasicBlock.new(2)}});
  cx.panic=P.Unwind;cx.proc=new Procedure(abi("Rust"));
  expect(run(cx,new Exit("Call")).action.tag).toBe("Continue");
  cx.drop=P.ImmediateAbort;
  expect(run(cx,new Exit("Drop")).action.tag).toBe("Unreachable");
  cx.fnLike=false;
  expect(run(cx,call()).len).toBe(3);
  cx.fnLike=true;cx.proc.tag="Error";
  expect(run(cx,new Exit("Drop")).len).toBe(3);
});

test("MIR and the ABI lookup run together under Bun JIT and Native AOT",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-unwind-"));
  try{
    for(const f of ["../output/rustc_middle/src/ty/layout.fn_can_unwind.ts",
      "../output/rustc_mir_transform/src/abort_unwinding_calls.ts","unwind-aot.ts"]){
      const file=join(import.meta.dir,f),native=buildProbe(dir,file);
      expect(native.causes,native.log).toBe(0);
      for(const cmd of [[process.execPath,file],[native.probe]]){
        const result=Bun.spawnSync(cmd,{cwd:dir});
        expect(result.exitCode,result.stderr.toString()).toBe(0);
        expect(result.stdout.toString()).toBe(f==="unwind-aot.ts"?
          "Call Terminate 2 UnwindTerminate\nDrop Terminate 2 UnwindTerminate\nAssert Terminate 2 UnwindTerminate\nFalseUnwind Terminate 2 UnwindTerminate\nInlineAsm Unreachable 2 UnwindTerminate\nC-unwind Cleanup 3 UnwindTerminate\nC Unreachable 2 UnwindTerminate\n15\n":"");
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);
