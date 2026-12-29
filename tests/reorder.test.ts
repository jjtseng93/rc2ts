import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {auditProbe,buildProbe} from "./native-audit";
import {verifyPass} from "./patch-pass-fixture";
import {IndexVec,Rows,Cow,Local} from "../output/rustc_mir_transform/src/prettify.api";

test("the order of the MIR loans and the source of every index are checked",()=>
  verifyPass("prettify",(source,gen)=>{
    const renamed=gen(source.replaceAll("ReorderLocals","順序調整器").replaceAll("LocalFinder","尋找者")
      .replaceAll("permute","重新排列").replaceAll("updater","更新器").replaceAll("track(","追蹤(")
      .replace("// FIXME:", "// 🦀 FIXME:"));
    for(const name of ["順序調整器","尋找者","重新排列","更新器","追蹤(","// 🦀 FIXME:"])expect(renamed).toContain(name);
    for(const [from,to] of [
      ["map[p.0]","map[p.1]"],[".copied()",".rev().copied()"],["context.is_use()","context.is_borrow()"],
      ["0..=body.arg_count","0..body.arg_count"],["*succ = self.map[*succ]","*succ = START_BLOCK"],
      ["visit_body_preserves_cfg","visit_body"],["updater.visit_body(body);",""],
      ["permute(&mut body.local_decls, &updater.map);",""],["self.map.push(l);",""],
      ["PassPolicy::optional(false)","PassPolicy::optional(true)"],["rustc_index::bit_set","crate::bit_set"]
    ]){
      const changed=source.replace(from,to);
      expect(changed).not.toBe(source);
      expect(()=>gen(changed)).toThrow();
    }
  },"../rust/library"),180_000);

test("the inverse includes both debug sums, wide indices and checked lookups",()=>{
  const map=(...values:number[])=>IndexVec.from(values).iter().copied().collect();
  const inverse=map(2,0,1).invert_bijective_mapping();
  expect(inverse.debug()).toBe("[1, 2, 0]");
  expect(map().invert_bijective_mapping().len()).toBe(0);
  expect(()=>map(1,1).invert_bijective_mapping()).toThrow("input [1, 1]");
  expect(()=>map(1,1,1).invert_bijective_mapping()).toThrow("result [1, 1, 1]");
  expect(()=>map(0,0,3).invert_bijective_mapping()).toThrow("index out of bounds");
  expect(()=>Local.from_usize(0xffff_ffff)).toThrow();
  expect(map(0xffff_ffff).at(0)).toBe(0xffff_ffff);
  expect(()=>map(0x1_0000_0000)).toThrow();
  expect(()=>inverse.at(-1)).toThrow();
  const rows=new Rows(["🦀","中文"]);
  const old=rows.take();
  expect(rows.len()).toBe(0);
  expect(old.at(1)).toBe("中文");
  const original=[3,1,2];
  const elems=Cow.Borrowed(original);
  expect(elems.owned()).toBeUndefined();
  elems.set(0,1);
  elems.set(1,3);
  expect(elems.get(0)).toBe(1);
  expect(original).toEqual([3,1,2]);
  expect(elems.owned()).toEqual([1,3,2]);
});

test("cache-invalidating and preserving walks share the same MIR in native code",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-reorder-")),root=resolve(import.meta.dir,"..");
  try{
    for(const file of ["rustc_index/src/slice.inverse","rustc_middle/src/mir/visit.edit","rustc_middle/src/mir/visit.keep",
      "rustc_mir_transform/src/prettify"]){
      const {log,causes}=auditProbe(dir,join(root,"output",file+".ts"));
      expect(causes,log).toBe(0);
    }
    const entry=join(import.meta.dir,"reorder-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,entry],[probe]]){
      const result=Bun.spawnSync(cmd,{cwd:dir});
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString().trim()).toBe("remapped");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);
