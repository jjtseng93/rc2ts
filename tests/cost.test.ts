import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {auditProbe,buildProbe} from "./native-audit";
import {verifyPass} from "./patch-pass-fixture";

import {bits} from "./type-folder-fixture";

test("score constants, classifier alternatives and MIR visitor data flow",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-cost-flags-")),flags=join(dir,"bitflags-2.13.2");
  try{
    await Bun.write(join(flags,"Cargo.toml"),'[package]\nname="bitflags"\nversion="2.13.2"\nedition="2021"\n');
    await Bun.write(join(flags,"src/lib.rs"),bits);
    await verifyPass("cost_checker",(source,gen)=>{
    const renamed=gen(source.replaceAll("CostChecker","區塊費用估計器").replaceAll("is_call_like","呼叫類型術語")
      .replaceAll("INSTR_COST","指令處理費用").replace("usize = 5;","usize = 7;")
      .replace("// Assigning","// 🦀 Assigning"));
    for(const text of ["區塊費用估計器","呼叫類型術語","指令處理費用:usize = 7","// 🦀 Assigning"])
      expect(renamed).toContain(text);
    expect(gen(source.replace("+= RESUME_PENALTY","+= CALL_PENALTY"))).toContain("UnwindResume:\n                self.penalty += CALL_PENALTY;");
    for(const [from,to] of [
      ["visit_statement(","other("],["self.super_terminator(terminator, loc)",""],
      [".intrinsic(def_id)",".intrinsic(v)"],["usize::saturating_sub","usize::wrapping_sub"],
      ["is_optional_overflow_check()","is_overflow()"],["rustc_span::bug","crate::bug"],
      ["| FalseUnwind { .. }",""],[".filter(",".map("],["INSTR_COST: usize = 5","INSTR_COST: usize = 5 * 7"]
    ]){
      const changed=source.replace(from,to);
      expect(changed).not.toBe(source);
      expect(()=>gen(changed)).toThrow();
    }
  },"../rust/library",[flags]);
  }finally{rmSync(dir,{recursive:true,force:true});}
},180_000);

test("shared cost visitor and EarlyBinder execute against real MIR data",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-cost-")),root=resolve(import.meta.dir,"..");
  try{
    for(const file of ["rustc_middle/src/mir/mod.cost","rustc_middle/src/mir/visit.cost",
      "rustc_mir_transform/src/cost_checker","rustc_mir_transform/src/cost_checker.api"]){
      const {log,causes}=auditProbe(dir,join(root,"output",file+".ts"));
      expect(causes,log).toBe(0);
    }
    const entry=join(import.meta.dir,"cost-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,entry],[probe]]){
      const result=Bun.spawnSync(cmd,{cwd:dir});
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString().trim()).toBe("285 0");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);
