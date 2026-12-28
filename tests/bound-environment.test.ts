import {expect,test} from "bun:test";
import {appendFileSync,mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {sourceOptions} from "../src/source-options";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";
import {passSources} from "./pass-sources";
import {impl} from "../output/rustc_infer/src/infer/outlives/env";
import {ty,Clauses,OutlivesBound} from "../output/rustc_infer/src/infer/outlives/mod.api";
import {explicit_outlives_bounds} from "../output/rustc_infer/src/infer/outlives/mod.explicit";

const root=join(import.meta.dir,"../compiler"),out=join(import.meta.dir,"../output");
const relative="rustc_infer/src/infer/outlives/";

test("environment imports and bound direction must agree with the relation and its consumer",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-bounds-"));
  try{
    const [dep,hash,attr]=await passSources(dir);
    appendFileSync(join(hash,"src/lib.rs"),"pub type FxHashSet<T> = std::collections::HashSet<T,FxBuildHasher>;");
    appendFileSync(join(dep,"src/macros.rs"),`
#[macro_export] macro_rules! debug {
  ($($t:tt)*) => { $crate::event!(target: module_path!(), $crate::Level::DEBUG, $($t)*) };
}`);
    const {targets}=sourceOptions(["--compiler-targets"]);
    const index=moduleIndex(root,dir,hostCfg(),new Map(),"../rust/library",[dep,hash,attr],undefined,undefined,undefined,targets);
    const loaded=new Map<string,string>();
    for(const file of ["rustc_data_structures/src/transitive_relation","rustc_infer/src/infer/free_regions"])
      loaded.set(join(root,file+".rs"),readFileSync(join(out,file+".ts"),"utf8"));
    const file=join(root,relative+"env.rs"),dest=index.target(file),rs=readFileSync(file,"utf8");
    const run=(s:string)=>translate(s,dest,index.resolver(file,dest,x=>loaded.get(x),true));
    const ts=run(rs);
    expect(similarity(rs,ts)).toBeGreaterThanOrEqual(.6);
    expect(readFileSync(join(out,relative+"env.ts"),"utf8")).toEndWith(ts);
    for(const line of rs.match(/\/\/[^\n]*/g)??[])expect(ts).toContain(line);
    expect(run(rs.replaceAll("region_relation","accumulator"))).toContain("accumulator.add(r_a,r_b)");
    expect(run(rs.replaceAll("r_a","shorter"))).toContain("r_a:shorter");
    for(const [before,after] of [
      ["use tracing::debug","use other::debug"],[".chain(extra_bounds)",".chain([])"],
      ["region_relation.add(r_a, r_b)","region_relation.add(r_b, r_a)"],
      ["GenericKind::Alias(alias_b)","GenericKind::Param(alias_b)"],
      ["ty::ReLateParam(_)","ty::ReBound(..)"],["relation: region_relation.freeze()","relation: other.freeze()"],
      ["{r_a:?}, {r_b:?}","{r_b:?}, {r_a:?}"],["#[derive(Clone)]","#[derive(Default)]"],
    ])expect(()=>run(rs.replace(before,after))).toThrow();
    loaded.clear();
    expect(()=>run(rs)).toThrow();
  }finally{rmSync(dir,{recursive:true,force:true});}
},60000);

test("borrowed clauses stay lazy; free regions are reversed, bound regions are rejected",()=>{
  class R extends ty.Region<void>{
    constructor(public name:string,private tag:"ReStatic"|"ReBound"){super()}
    kind(){return {tag:this.tag}}
    is_param(){return false}
    is_free(){return this.tag==="ReStatic"}
  }
  const a=new R("🦀","ReBound"),b=new R("b","ReStatic");
  let calls=0;
  const first={as_region_outlives_clause(){calls++;return {no_bound_vars:()=>[a,b] as const}}};
  const env={caller_bounds:()=>({non_trait_clauses:()=>({iter:()=>new Clauses([first,first])})})};
  const bounds=explicit_outlives_bounds(env);
  expect(calls).toBe(0);
  expect(bounds.next()).toEqual(OutlivesBound.RegionSubRegion(b,a));
  expect(calls).toBe(1);
  expect(()=>impl<void>().from_normalized_bounds(env,[],[],new Set())).toThrow(/unexpected regions/);
  expect(calls).toBe(2);
});

test("mixed native and JIT callers traverse the actual frozen relation",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-bounds-aot-"));
  try{
    for(const entry of ["env.api","env","mod.api","mod.explicit"])
      expect(auditProbe(dir,"output/"+relative+entry+".ts").causes).toBe(0);
    const {causes,probe}=buildProbe(dir,"tests/bound-environment-aot.ts");
    expect(causes).toBe(0);
    for(const entry of [[probe],[process.execPath,"tests/bound-environment-aot.ts"]]){
      const run=Bun.spawnSync(entry);
      expect(run.exitCode).toBe(0);
      expect(run.stdout.toString().trim()).toBe("true false 3 true\n4 0 0");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},180000);
