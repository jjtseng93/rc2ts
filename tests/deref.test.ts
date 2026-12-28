import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {auditProbe,buildProbe} from "./native-audit";
import {verifyPass} from "./patch-pass-fixture";
import {run} from "./deref-aot";
import {Derefer} from "../output/rustc_mir_transform/src/deref_separator";

test("mutable place projection checks the original visitor, interning API and queue",()=>
  verifyPass("deref_separator",(source,gen)=>{
    const renamed=gen(source.replaceAll("Derefer","解參照").replaceAll("DerefChecker","檢查器")
      .replaceAll("p_ref","前綴").replaceAll("place_local","中繼區域").replaceAll("temp_place","新位置"));
    for(const name of ["解參照","檢查器","p_ref:前綴","中繼區域","新位置"])expect(renamed).toContain(name);
    for(const [from,to] of [
      ["[1..]","[0..]"],["WithRetag::No","WithRetag::Yes"],["VarDebugInfo","StorageLive"],
      ["Operand::Copy","Operand::Move"],["last_len..","0.."],["idx == last_deref_idx","idx != last_deref_idx"],
      ["checker.patcher.apply(body);",""],["*place = temp_place;",""],
      ["as_mut_preserves_cfg","as_mut"],["deref_finder(tcx, body, true)","deref_finder(tcx, body, false)"]
    ]){
      const changed=source.replaceAll(from,to);
      expect(changed).not.toBe(source);
      expect(()=>gen(changed)).toThrow();
    }
  }),180_000);

test("deref chains produce ordered temporaries and keep first derefs and debug places unchanged",()=>{
  const pass=new Derefer();
  expect(pass.name()).toBe("Derefer");
  expect(pass.profiler_name()).toBe("mir_pass_derefer");
  expect(run(true)).toBe(5);
  expect(run(false)).toBe(5);
});

test("the mutable visitor and real edit queue run under JIT and Native AOT",()=>{
  const root=resolve(import.meta.dir,".."),dir=mkdtempSync(join(tmpdir(),"rc2ts-deref-"));
  try{
    for(const name of ["deref_separator","deref_separator.api"]){
      const {log,causes}=auditProbe(dir,join(root,"output/rustc_mir_transform/src/"+name+".ts"));
      expect(causes,log).toBe(0);
    }
    for(const file of ["deref-aot.ts","deref-mixed-aot.ts"]){
      const entry=join(import.meta.dir,file),{probe,log,causes}=buildProbe(dir,entry);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,entry],[probe]]){
        const result=Bun.spawnSync(cmd,{cwd:dir});
        expect(result.exitCode,result.stderr.toString()).toBe(0);
        expect(result.stdout.toString().trim()).toBe("5 5");
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);
