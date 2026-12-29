import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {auditProbe,buildProbe} from "./native-audit";
import {verifyPass} from "./patch-pass-fixture";
import {onTrace,type TraceEvent} from "../src/flow";
import {run} from "./uninhabited-aot";
import {DefKind} from "../output/rustc_mir_transform/src/lint_and_remove_uninhabited.api";
import {LintAndRemoveUninhabited} from "../output/rustc_mir_transform/src/lint_and_remove_uninhabited";

test("call return edges keep the two sweeps, recursive search and lint arguments",()=>
  verifyPass("lint_and_remove_uninhabited",(source,gen)=>{
    const renamed=gen(source.replaceAll("LintAndRemoveUninhabited","移除回傳")
      .replaceAll("find_unreachable_code_from","查找不可達").replaceAll("target_bb","目標區塊")
      .replaceAll("return_ty_is_inhabited","有回傳值"));
    for(const name of ["移除回傳","查找不可達","目標區塊","有回傳值"])expect(renamed).toContain(name);
    for(const [from,to] of [
      ["*target = None;",""],[".as_mut()",".as_mut_preserves_cfg()"],["!ty.is_never()","ty.is_never()"],
      ["DefKind::AssocFn","DefKind::Closure"],["PassPolicy::Required","PassPolicy::Optional"],
      ["StatementKind::StorageDead(_)","StatementKind::Nop"],["is_unit()","is_never()"],
      ["== &[bb]","!= &[bb]"],["UNREACHABLE_CODE,","UNUSED_MUT,"],
      ["orig: orig_span","orig: target_loc.span"],["in_external_macro","is_visible"],
    ]){
      const changed=source.replaceAll(from,to);
      expect(changed).not.toBe(source);
      expect(()=>gen(changed)).toThrow();
    }
  }),180_000);

const messages="unreachable definition 90 0,unreachable expression 100 1#2";
test("calls with uninhabited results lose targets even when no lint is emitted",()=>{
  const pass=new LintAndRemoveUninhabited();
  expect(pass.name()).toBe("LintAndRemoveUninhabited");
  const events:TraceEvent[]=[];
  const stop=onTrace(e=>events.push(e));
  try{
    expect(run(DefKind.Fn)).toBe(messages);
    expect(run(DefKind.AssocFn,undefined,true)).toBe("unreachable expression 100 1#1");
    expect(run(DefKind.Const)).toBe("#0");
    expect(events.map(e=>e.pattern)).toEqual(["?def_id","?def_id","?def_id"]);
    expect(events[0].value).toBe(events[2].value);
  }finally{stop();}
});

test("the return-edge pass runs alone and with the edit queue under JIT and Native AOT",()=>{
  const root=resolve(import.meta.dir,".."),dir=mkdtempSync(join(tmpdir(),"rc2ts-uninhabited-"));
  try{
    for(const name of ["lint_and_remove_uninhabited","lint_and_remove_uninhabited.api"]){
      const {log,causes}=auditProbe(dir,join(root,"output/rustc_mir_transform/src/"+name+".ts"));
      expect(causes,log).toBe(0);
    }
    for(const file of ["uninhabited-aot.ts","uninhabited-mixed-aot.ts"]){
      const entry=join(import.meta.dir,file),{probe,log,causes}=buildProbe(dir,entry);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,entry],[probe]]){
        const result=Bun.spawnSync(cmd,{cwd:dir});
        expect(result.exitCode,result.stderr.toString()).toBe(0);
        expect(result.stdout.toString().trim()).toBe(messages+(file.includes("mixed")?" #0":" #0 #0 unreachable expression 100 1#1"));
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);
