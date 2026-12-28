import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {obligationCause} from "../src/obligation-cause";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";

const root=join(import.meta.dir,"../compiler"),out=join(import.meta.dir,"../output");
const rel="rustc_traits/src/normalize_erasing_regions",cause="rustc_middle/src/traits/mod.cause";

test("the installed provider follows the declared query and all nested clause patterns",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-norm-"));
  try{
    const dep=join(dir,"tracing-0.1.0");
    await Bun.write(join(dep,"Cargo.toml"),'[package]\nname="tracing"\nversion="0.1.0"\nedition="2021"\n');
    await Bun.write(join(dep,"src/lib.rs"),"mod macros;");
    await Bun.write(join(dep,"src/macros.rs"),`
#[macro_export] macro_rules! debug {
  ($($t:tt)*) => { $crate::event!(target: module_path!(), $crate::Level::DEBUG, $($t)*) };
}`);
    const file=join(root,rel+".rs"),source=readFileSync(file,"utf8");
    for(const debug of [true,false]){
      const cfg=hostCfg();
      if(!debug)cfg.delete("debug_assertions");
      const index=moduleIndex(root,join(dir,debug?"debug":"release"),cfg,undefined,undefined,[dep]);
      const dest=index.target(file),resolver=index.resolver(file,dest,()=>undefined,true);
      const run=(s:string)=>translate(s,dest,resolver);
      const ts=run(source);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      expect(ts.includes("debug_assert(normalized_value === resolved_value)")).toBe(debug);
      expect(ts.includes("erased.debug()")).toBe(debug);
      expect(ts).toContain("assert_eq(");
      for(const line of source.match(/\/\/[^\n]*/g)??[])expect(ts).toContain(line);
      if(!debug)continue;
      expect(readFileSync(join(out,rel+".ts"),"utf8")).toEndWith(ts);
      const ctx=resolver.recordIndex!(),owner=ctx.scope.find(["ObligationCause"])!.owner;
      const projected=obligationCause(ctx,owner);
      const emitted=readFileSync(join(out,cause+".ts"),"utf8");
      expect(emitted).toEndWith(projected.ts);
      expect(similarity(projected.rust,emitted)).toBeGreaterThanOrEqual(.6);
      const src=owner.source();
      for(const key of ["dummy_with_span","CRATE_DEF_ID","default","new","misc","into","Misc","Arc"]){
        const implementations=src.implementations.map(d=>({...d,row:d.row.map(k=>k===key?"unknown":k)}));
        expect(()=>obligationCause(ctx,{...owner,source:()=>({...src,implementations})}),key).toThrow();
      }
      expect(run(source.replaceAll("not_outlives_predicate","is_other"))).toContain(".find(p => is_other(p.predicate))");
      expect(run(source.replace("TypeOutlives(..)) => false","TypeOutlives(..)) => true"))).toContain("TypeOutlives): return true;");
      for(const [from,to] of [
        ["use tracing::debug","use unknown::debug"],["try_normalize_generic_arg_after_erasing_regions:","other:"],
        ["ObligationCause::dummy()", "ObligationCause::other()"],["query_normalize(value)","query_normalize(goal)"],
        ["RegionOutlives(..)","Trait(..)"],["ConstArgHasType(..)","ConstArgHasType(_)"],["Ambiguous =>","Invalid =>"],
        ["debug_assert_eq!(normalized_value, resolved_value)","debug_assert_eq!(value, resolved_value)"],
        ["next_trait_solver()","solver()"],[".find(",".all("],["Err(NoSolution) => Err(NoSolution)","Err(NoSolution) => Ok(value)"]
      ]){
        expect(source).toContain(from);expect(()=>run(source.replace(from,to)),to).toThrow();
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("JIT and native AOT check both solvers, failed normalization, obligations, tracing and invalid tags",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-normalize-"));
  try{
    for(const path of [rel,rel+".inputs",cause,cause+".inputs"]){
      const audit=auditProbe(dir,join(out,path+".ts"));
      expect(audit.causes,audit.log).toBe(0);
    }
    const entry=join(import.meta.dir,"normalization-provider-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const command of [[process.execPath,entry],[probe]]){
      const result=Bun.spawnSync(command);
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString().trim().split("\n")).toEqual([
        "參數🐙","no","infer","no","obligation","obligation","invalid","invalid","42 8 3 8 99"
      ]);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);
