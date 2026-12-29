import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {auditProbe,buildProbe} from "./native-audit";
import {verifyPass} from "./patch-pass-fixture";
import {run} from "./enum-branches-aot";

test("switch discriminants require a matching local, stable variant guards and a cloned default",()=>
  verifyPass("unreachable_enum_branching",(source,gen)=>{
    const renamed=gen(source.replaceAll("UnreachableEnumBranching","列舉分支")
      .replaceAll("allowed_variants","可能變體").replaceAll("get_switched_on_type","查詢型別"));
    for(const name of ["列舉分支","可能變體","查詢型別"])expect(renamed).toContain(name);
    for(const [from,to] of [
      ["Operand::Move(p)","Operand::Copy(p)"],["l.as_local() == Some(local)","l.as_local() != Some(local)"],
      ["!layout.is_uninhabited()","layout.is_uninhabited()"],["allowed_variants.len() <= 1","allowed_variants.len() < 1"],
      ["targets.add_target(last_variant, targets.otherwise());",""],["targets.iter().count()","0"],
      ["if bb_data.is_cleanup","if !bb_data.is_cleanup"],["!allowed_variants.remove","allowed_variants.remove"],
    ]){
      const changed=source.replaceAll(from,to);
      expect(changed).not.toBe(source);
      expect(()=>gen(changed)).toThrow();
    }
  }),180_000);

const expected="Return|Return|Return|0,12,2,12|12,12,12|12,1,12|0,1,2|0,1,2|0,1,2|0,1,2|0,1,2|0,1,2|Unreachable";
test("uninhabited layouts, implicit discriminants, unknown layouts and wide u128 values",()=>{
  const {blocks,report}=run();
  expect(report).toBe(expected);
  expect(blocks.values[12].is_empty_unreachable()).toBe(true);
  expect(blocks.changes).toBe(1);
});
test("enum branches execute with constant folding and the edit queue",()=>{
  const root=resolve(import.meta.dir,".."),dir=mkdtempSync(join(tmpdir(),"rc2ts-switch-"));
  try{
    for(const name of ["rustc_mir_transform/src/patch.inputs",
        "rustc_mir_transform/src/unreachable_enum_branching","rustc_mir_transform/src/unreachable_enum_branching.api"]){
      const {log,causes}=auditProbe(dir,join(root,"output/"+name+".ts"));
      expect(causes,log).toBe(0);
    }
    for(const file of ["enum-branches-aot.ts","enum-branches-mixed-aot.ts"]){
      const entry=join(import.meta.dir,file),{probe,log,causes}=buildProbe(dir,entry);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,entry],[probe]]){
        const result=Bun.spawnSync(cmd,{cwd:dir});
        expect(result.exitCode,result.stderr.toString()).toBe(0);
        expect(result.stdout.toString().trim()).toBe(expected);
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);
