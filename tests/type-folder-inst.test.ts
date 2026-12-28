import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";
import {bits} from "./type-folder-fixture";

const root=join(import.meta.dir,"../compiler"),out=join(import.meta.dir,"../output");
const rel="rustc_infer/src/infer/canonical/instantiate",storage="rustc_type_ir/src/data_structures/delayed_map";

test("canonical extensions resolve the expansion, caches, bound variants and both visitor traits",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-inst-"));
  try{
    const flags=join(dir,"bitflags-2.13.2");
    await Bun.write(join(flags,"Cargo.toml"),'[package]\nname="bitflags"\nversion="2.13.2"\nedition="2021"\n');
    await Bun.write(join(flags,"src/lib.rs"),bits);
    const file=join(root,rel+".rs"),source=readFileSync(file,"utf8");
    const index=moduleIndex(root,dir,hostCfg(),new Map(),"../rust/library",[flags]);
    const dest=index.target(file),table=readFileSync(join(out,storage+".ts"),"utf8");
    const resolver=index.resolver(file,dest,dep=>dep===join(root,storage+".rs")?table:undefined,true);
    const run=(s:string)=>translate(s,dest,resolver);
    const ts=run(source);
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
    for(const line of source.match(/\/\/[^\n]*/g)??[])expect(ts).toContain(line);
    expect(readFileSync(join(out,rel+".ts"),"utf8")).toEndWith(ts);
    expect(run(source.replaceAll("CanonicalInstantiator","Substitution"))).toContain("new Substitution(");
    expect(run(source.replaceAll("highest_var_in_clauses(","greatest_var(").replace("highest_var_in_clauses<","greatest_var<"))).toContain("function greatest_var<");
    for(const [from,to] of [
      ["rustc_macros::extension","other::extension"],["pub trait CanonicalExt","trait CanonicalExt"],
      ["projection_fn(&self.value)","projection_fn(&self.value.clone())"],["ty::BoundVarIndexKind::Canonical","ty::BoundVarIndexKind::Bound"],
      ["expect_ty()","expect_const()"],["visitor.max_var","visitor.max_var + 1"],["HAS_CANONICAL_BOUND","HAS_TY_INFER"],
      ["..=index","..index"],["self.cache.insert(t, res)","self.cache.insert(res, t)"],
      ["highest_var_in_clauses_cache","other_cache"],["p.super_fold_with(self)","p.fold_with(self)"]
    ]){
      expect(source).toContain(from);expect(()=>run(source.replaceAll(from,to)),to).toThrow();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);
test("JIT and Native AOT instantiate canonical args and use the shortest valid prefix for memoization",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-inst-aot-"));
  try{
    for(const path of [rel,rel+".inputs"]){
      const audit=auditProbe(dir,join(out,path+".ts"));
      expect(audit.causes,audit.log).toBe(0);
    }
    const entry=join(import.meta.dir,"type-folder-inst-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const command of [[process.execPath,entry],[probe]]){
      const result=Bun.spawnSync(command);
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString().trim().split("\n")).toEqual([
        "true 0 0 0","true 33 1 0","true 33 1 1","true"
      ]);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);
