import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {hashDependency} from "./stable-hash-dependency";
import {verifyPass} from "./patch-pass-fixture";
import {auditProbe,buildProbe} from "./native-audit";
import {SESSION_GLOBALS} from "../src/compat";
import {def_path_hash_depends_on_crate_id} from "../output/rustc_hir_id/src/tests";
import {StableCrateId,DefPathHash,DefKey,DefPathData,Hash64,vec} from "../output/rustc_hir_id/src/tests.api";

test("definition identity checks resolve the original Hash64, path methods and symbol session",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-id-types-"));
  try{
    await verifyPass({file:"rustc_hir_id/src/tests.rs"},(rs,run)=>{
      const code=run(rs.replaceAll("mk_test_hash","路徑值").replaceAll('"foo"','"測試🦀"')
        .replaceAll("id0","first_id").replaceAll("Edition2024","Edition2021")
        .replace('"1".to_string()','"一".to_string(),"二".to_string()').replace("CrateRoot","Closure"));
      for(const text of ['vec("一","二")','Symbol.intern("測試🦀")',"Edition.Edition2021","let first_id","路徑值(first_id)","DefPathData.Closure"])
        expect(code).toContain(text);
      for(const [a,b] of [
        ["Hash64::new","Hash64::other"],["h1.local_hash","h0.local_hash"],
        ["CrateRoot","TypeNs"],["CrateRoot","Unknown"],["Edition2024","Edition2099"],
        ["disambiguator: 0","disambiguator: 4294967296"],["false, vec","None, vec"],
        ["compute_stable_hash","to_string"],["assert_ne!","assert_eq!"],["to_string()","len()"],
      ]){
        expect(rs).toContain(a);
        expect(()=>run(rs.replace(a,b)),a).toThrow();
      }
    },"../rust/library",[await hashDependency(dir)]);
  }finally{rmSync(dir,{recursive:true,force:true})}
},180000);

test("hashing follows UTF-8 order, integer widths, enum discriminants, and the parent crate",()=>{
  expect(SESSION_GLOBALS.is_set()).toBeFalse();
  def_path_hash_depends_on_crate_id();
  expect(SESSION_GLOBALS.is_set()).toBeFalse();
  const create=(...m:string[])=>StableCrateId.new("🦀",false,vec(...m),"");
  const id=create("a","𐀀","\ue000","b","a");
  expect(id.as_u64()).toBe(create("𐀀","b","a","\ue000","b","b").as_u64());
  expect(create("ab","c").as_u64()).not.toBe(create("a","bc").as_u64());
  expect(create().as_u64()).not.toBe(create("").as_u64());
  expect(create("a").as_u64()).not.toBe(StableCrateId.new("🦀",true,vec("a"),"").as_u64());
  expect(()=>create("\udc00")).toThrow();
  const parent=DefPathHash.new(id,Hash64.new(0xfedcba9876543210n));
  const paths=(data:DefPathData,disambiguator=0)=>DefKey.compute_stable_hash({
    parent:null,disambiguated_data:{data,disambiguator},
  },parent);
  const values=new Set<bigint>();
  for(const variant of Object.values(DefPathData)){
    const path=paths(typeof variant==="number"?variant:variant("𠮷🦀"));
    expect(path.stable_crate_id().as_u64()).toBe(id.as_u64());
    values.add(path.local_hash().inner);
  }
  expect(values.size).toBe(Object.keys(DefPathData).length);
  expect(values.has(paths(DefPathData.TypeNs("𠮷")).local_hash().inner)).toBeFalse();
  expect(values.has(paths(DefPathData.CrateRoot,0xffffffff).local_hash().inner)).toBeFalse();
  expect(()=>paths(DefPathData.CrateRoot,0x100000000)).toThrow();
  expect(()=>paths(DefPathData.Impl,-1)).toThrow();
});

test("the real hash path and a mixed caller agree with Rust in JIT and Native",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-crate-id-"));
  try{
    for(const f of ["rustc_hir_id/src/tests","rustc_span/src/def_id.paths","rustc_hir_id/src/definitions.paths",
                    "rustc_hir_id/src/definitions.hash","rustc_span/src/def_id.hash"]){
      const a=auditProbe(dir,join(import.meta.dir,"../output",f+".ts"));
      expect(a.causes,a.log).toBe(0);
    }
    const entry=join(import.meta.dir,"definition-paths-aot.ts"),built=buildProbe(dir,entry);
    expect(built.causes,built.log).toBe(0);
    // Original DefPathHash, StableCrateId and DefKey methods, rustc-stable-hash 0.1.2.
    // Unicode metadata deliberately sorts differently by UTF-16 and by UTF-8.
    const expected=[
      "12664393663123785712n 4790724080548852742n",
      "12664393663123785712n 913814397890167496n",
      "12664393663123785712n 15248125035889812348n",
      "12664393663123785712n 12324007257627455356n",
    ];
    const forced=[
      "8789505706675910273n 7353497347124074650n",
      "8789505706675910273n 6192757442765326868n",
      "8789505706675910273n 8340033636346429325n",
      "8789505706675910273n 17489314857980010285n",
    ];
    for(const cmd of [[process.execPath,entry],[built.probe]]){
      const env={...process.env};
      delete env.RUSTC_FORCE_RUSTC_VERSION;
      for(const result of [expected,forced]){
        if(result===forced)env.RUSTC_FORCE_RUSTC_VERSION="覆蓋🦀";
        const p=Bun.spawnSync(cmd,{env});
        expect(p.exitCode,p.stderr.toString()).toBe(0);
        expect(p.stdout.toString().trim().split("\n")).toEqual(result);
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true})}
},180000);
