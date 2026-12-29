import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {auditProbe,buildProbe} from "./native-audit";
import {verifyPass} from "./patch-pass-fixture";
import {cx,external,report,restricted,run,unrestricted} from "./fields-aot";
import {CheckMutRestriction} from "../output/rustc_mir_transform/src/check_mut_restriction";
import {with_no_trimmed_paths,with_crate_prefix} from "../output/rustc_middle/src/ty/mod.flags";

test("constructor and field visitors preserve matches, both spans and recursion",()=>
  verifyPass("check_mut_restriction",(source,gen)=>{
    const renamed=gen(source.replaceAll("CheckMutRestriction","欄位檢查")
      .replaceAll("MutRestrictionChecker","檢查器").replaceAll("adt_did","資料識別碼"));
    for(const name of ["欄位檢查","檢查器","資料識別碼"])expect(renamed).toContain(name);
    for(const [from,to] of [
      ["constant.span","self.mutating_span"],["!mut_restriction.is_allowed_in","mut_restriction.is_allowed_in"],
      ["self.super_place(place, context, location);",""],[".is_mutating_use()",".is_borrow()"],
      ["self.tcx.parent(self.tcx.parent(def_id))","self.tcx.parent(def_id)"],
      [".stricter_of(",".weaker_of("],["variant.fields[*field_idx]","variant.fields[0]"],
    ]){
      const changed=source.replaceAll(from,to);
      expect(changed).not.toBe(source);
      expect(()=>gen(changed)).toThrow();
    }
  }),180_000);

test("restriction ordering and print scopes match the crate boundary",()=>{
  expect(unrestricted.restriction_path(cx)).toBe("");
  expect(()=>unrestricted.expect_span()).toThrow("unrestricted");
  expect(unrestricted.stricter_of(restricted,cx)).toBe(restricted);
  expect(restricted.stricter_of(unrestricted,cx)).toBe(restricted);
  expect(()=>restricted.stricter_of(external,cx)).toThrow("same crate");
  expect(external.restriction_path(cx)).toBe("other");
  expect(with_crate_prefix(()=>{
    expect(with_crate_prefix()).toBe(true);
    expect(with_no_trimmed_paths()).toBe(false);
    expect(restricted.restriction_path(cx)).toBe("crate::色彩🎨");
    expect(with_crate_prefix()).toBe(true);
    expect(with_no_trimmed_paths()).toBe(false);
    return "ok";
  })).toBe("ok");
  expect(()=>restricted.restriction_path({
    is_descendant_of:cx.is_descendant_of,
    def_path_str(){throw Error("format");}
  })).toThrow("format");
  expect(with_crate_prefix()).toBe(false);
  expect(with_no_trimmed_paths()).toBe(false);
});

const messages=[10,10,11,20,21,31].map(n=>n+":crate::色彩🎨").join(",");
test("field and constructor diagnostics preserve active union selection, names and labels",()=>{
  expect(new CheckMutRestriction().name()).toBe("CheckMutRestriction");
  expect(report()).toBe(messages);
  const diagnostics=run();
  expect(diagnostics.length).toBe(6);
  for(const [i,d] of diagnostics.entries()){
    expect(d.restriction_span).toBe(restricted.expect_span());
    expect(d.label).toBe("field restricted here");
    expect(d.message).toContain("{$restriction_path}");
    if(d.kind==="MutOfRestrictedField"){
      expect(i).toBe(0);
      expect(d.name).toBe("藍");
      expect(d.message).toContain("cannot be mutated");
    }else{
      expect(i).toBeGreaterThan(0);
      expect(d.name).toBe("顏色");
      expect(d.descr).toBe("variant");
      expect(d.message).toContain("cannot be constructed");
    }
  }
  expect(run(true)).toEqual([]);
  expect(run(false,true)).toEqual([]);
});

test("field visitor executes with the edit queue and shared immutable walk",()=>{
  const root=resolve(import.meta.dir,".."),dir=mkdtempSync(join(tmpdir(),"rc2ts-fields-"));
  try{
    for(const name of ["rustc_middle/src/ty/mod.flags","rustc_middle/src/ty/mod.restrictions",
        "rustc_mir_transform/src/check_mut_restriction","rustc_mir_transform/src/check_mut_restriction.api"]){
      const {log,causes}=auditProbe(dir,join(root,"output/"+name+".ts"));
      expect(causes,log).toBe(0);
    }
    for(const file of ["fields-aot.ts","fields-mixed-aot.ts"]){
      const entry=join(import.meta.dir,file),{probe,log,causes}=buildProbe(dir,entry);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,entry],[probe]]){
        const result=Bun.spawnSync(cmd,{cwd:dir});
        expect(result.exitCode,result.stderr.toString()).toBe(0);
        expect(result.stdout.toString().trim()).toBe(messages+" 0 0");
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);
