import {test,expect} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {buildProbe} from "./native-audit";
import {verifyPass} from "./patch-pass-fixture";
import {Instance as Raw} from "../output/rustc_middle/src/ty/instance.Instance";
import {Instance,CallKind} from "../output/rustc_middle/src/ty/instance.mir";
import type {DefId} from "../output/rustc_middle/src/ty/instance.bind";

import {bits} from "./type-folder-fixture";

test("monomorphic MIR follows local names and rejects changed folding, evaluation and error arms",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-instance-flags-")),flags=join(dir,"bitflags-2.13.2");
  try{
    await Bun.write(join(flags,"Cargo.toml"),'[package]\nname="bitflags"\nversion="2.13.2"\nedition="2021"\n');
    await Bun.write(join(flags,"src/lib.rs"),bits);
    await verifyPass({file:"rustc_public_bridge/src/builder.rs"},(source,gen)=>{
      const ts=gen(source.replaceAll("BodyBuilder","建構器").replaceAll("mono_body","已具體化")
        .replace("Failed to evaluate instance constant","求值錯誤 🦀"));
      expect(ts).toContain("class 建構器");
      expect(ts).toContain("return 已具體化");
      expect(ts).toContain("求值錯誤 🦀");
      for(const [from,to] of [
        ["::Intrinsic(","::LlvmIntrinsic("],["new_raw(","new("],[".clone()",""],["||","&&"],
        ["AnonConst","Fn"],["visit_body(","visit_body_preserves_cfg("],["constant.span","self.span"],
        ["Reported(..)","TooGeneric(..)"],[".eval(",".try_eval("],["super_const_operand(","visit_const_operand("],
        ["mir::Const::Val","mir::Const::Unevaluated"],
      ]){
        const text=source.replace(from,to);
        expect(text).not.toBe(source);
        expect(()=>gen(text)).toThrow();
      }
    },"../rust/library",[flags]);
  }finally{rmSync(dir,{recursive:true,force:true});}
},240_000);

test("raw instances retain definition identity, reject escaping args and forward virtual and shim queries",()=>{
  const id:DefId={index:3 as DefId["index"],krate:0 as DefId["krate"],debug(){return "DefId(3)"}};
  const args={items:[],is_empty(){return true;},has_escaping_bound_vars(){return false;},debug(){return "[]";}};
  const raw=Raw.new_raw(id,args),current=Instance.new_raw(id,args);
  expect(current.def_id()).toBe(raw.def.Item);
  expect(raw.args).toBe(current.args);
  expect(current.args_for_mir_body()).toBe(args);
  for(const tag of ["Item","Intrinsic","LlvmIntrinsic","Virtual"] as const){
    const kind=tag==="Virtual"?new CallKind(tag,id,5):new CallKind(tag,id);
    expect(kind.def_id()).toBe(id);
    expect(kind.has_polymorphic_mir_body()).toBe(true);
  }
  for(const poly of [true,false]){
    const kind=new CallKind("Shim",{def_id(){return id;},has_polymorphic_mir_body(){return poly;}});
    expect(kind.def_id()).toBe(id);
    expect(new Instance({def:kind,args}).args_for_mir_body()).toBe(poly?args:null);
  }
  const escaping={...args,has_escaping_bound_vars(){return true;}};
  expect(()=>Raw.new_raw(id,escaping)).toThrow();
  expect(()=>Instance.new_raw(id,escaping)).toThrow();
});

for(const mixed of [false,true])test("monomorphic and anonymous bodies "+(mixed?"with CFG-preserving edits":"with evaluated operands and both errors"),()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-instance-"));
  try{
    const file=resolve(import.meta.dir,mixed?"instance-body-mixed-aot.ts":"instance-body-aot.ts");
    const {probe,causes}=buildProbe(dir,file);
    expect(causes).toBe(0);
    for(const cmd of [[process.execPath,file],[probe]]){
      const run=Bun.spawnSync(cmd,{cwd:dir});
      expect(run.exitCode).toBe(0);
      expect(run.stdout.toString().trim()).toBe(mixed?"instance\n3 blocks, 2 copies, 1 temporary, CFG preserved":"instance");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);
