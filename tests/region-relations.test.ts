import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";

const root=join(import.meta.dir,"../compiler"),out=join(import.meta.dir,"../output");
const rel="rustc_infer/src/infer/free_regions";

test("borrowed lifetime relations preserve the static guard and postdominator lookup",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-free-"));
  try{
    const dep=join(dir,"tracing-0.1.0");
    await Bun.write(join(dep,"Cargo.toml"),'[package]\nname="tracing"\nversion="0.1.0"\nedition="2021"\n');
    await Bun.write(join(dep,"src/lib.rs"),"mod macros;");
    await Bun.write(join(dep,"src/macros.rs"),`
#[macro_export] macro_rules! debug {
  ($($t:tt)*) => { $crate::event!(target: module_path!(), $crate::Level::DEBUG, $($t)*) };
}`);
    const file=join(root,rel+".rs"),source=readFileSync(file,"utf8");
    const index=moduleIndex(root,dir,hostCfg(),undefined,undefined,[dep]);
    const dest=index.target(file),resolver=index.resolver(file,dest,()=>undefined,true);
    const run=(s:string)=>translate(s,dest,resolver);
    const ts=run(source);
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
    for(const line of source.match(/\/\/[^\n]*/g)??[])expect(ts).toContain(line);
    expect(readFileSync(join(out,rel+".ts"),"utf8")).toEndWith(ts);
    expect(run(source.replaceAll("lub_param_regions","upper_bound"))).toContain("this.free_regions.upper_bound(");
    expect(run(source.replaceAll(/\br_b\b/g,"region_b"))).toContain("region_b.is_param()");
    for(const [from,to] of [
      ["use tracing::debug","use unknown::debug"],["r_a.is_free()","r_a.is_param()"],
      ["r_b.is_param()","r_b.is_free()"],["postdom_upper_bound(r_a, r_b)","postdom_upper_bound(r_b, r_a)"],
      ["check_relation(re_static, r_b)","check_relation(r_a, r_b)"],["r_a == r_b","r_a != r_b"],
      ["self.relation.contains(r_a, r_b)","self.relation.contains(r_b, r_a)"],[".copied()",".cloned()"],
      ["None => tcx.lifetimes.re_static","None => r_a"],["Some(r) => r","Some(r) => r_b"]
    ]){
      expect(source).toContain(from);expect(()=>run(source.replace(from,to)),to).toThrow();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("JIT and native AOT preserve region identity, aliases, invalid inputs and lookup order",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-region-"));
  try{
    for(const path of [rel,rel+".inputs"]){
      const audit=auditProbe(dir,join(out,path+".ts"));
      expect(audit.causes,audit.log).toBe(0);
    }
    const entry=join(import.meta.dir,"region-relations-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const command of [[process.execPath,entry],[probe]]){
      const result=Bun.spawnSync(command);
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString().trim().split("\n")).toEqual([
        "false 4 true 0","true true false 5","true true true","6 true 2","invalid subregion","invalid parameter"
      ]);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);
