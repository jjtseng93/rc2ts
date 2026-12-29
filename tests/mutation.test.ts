import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {auditProbe,buildProbe} from "./native-audit";
import {verifyPass} from "./patch-pass-fixture";

test("const mutation checks include the extended receiver lookup and diagnostic payload",()=>
  verifyPass("check_const_item_mutation",(source,gen)=>{
    const renamed=gen(source.replaceAll("CheckConstItemMutation","檢查常數項目寫入")
      .replaceAll("ConstMutationChecker","常數變更檢查執行緒")
      .replaceAll("target_local","接收器暫存區域").replace("// pattern","// 🦀 pattern"));
    for(const text of ["檢查常數項目寫入","常數變更檢查執行緒","接收器暫存區域","// 🦀 pattern"])
      expect(renamed).toContain(text);
    for(const [from,to] of [
      ["self.target_local = None;",""],["self.super_rvalue(rvalue, loc);",""],
      ["self.tcx.type_of(def_id)","self.tcx.type_of(local)"],["BorrowKind::Mut","BorrowKind::Shared"],
      ["unwrap_crate_local()","unwrap()"],["method_call, konst: item","method_call, konst: span"],
      ["find_self_call(self.tcx","other(self.tcx"],["!lhs.projection","lhs.projection"],
    ]){
      const changed=source.replace(from,to);
      expect(changed).not.toBe(source);
      expect(()=>gen(changed)).toThrow();
    }
  },"../rust/library"),180_000);

test("direct, reborrowed and unrelated temporaries keep distinct diagnostic locations",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-mutation-")),root=resolve(import.meta.dir,"..");
  try{
    for(const file of ["rustc_middle/src/mir/mod.receiver","rustc_middle/src/mir/visit.receiver",
      "rustc_mir_transform/src/check_const_item_mutation","rustc_mir_transform/src/check_const_item_mutation.api"]){
      const {log,causes}=auditProbe(dir,join(root,"output",file+".ts"));
      expect(causes,log).toBe(0);
    }
    const entry=join(import.meta.dir,"mutation-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,entry],[probe]]){
      const result=Bun.spawnSync(cmd,{cwd:dir});
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString().trim()).toBe("5");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);
