import {expect,test} from "bun:test";
import {appendFileSync,mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";
import {passSources} from "./pass-sources";
import {captureDebug} from "../src/linked";
import {onSpan} from "../src/host-spans";
import {Option} from "../src/compat";
import {max_universe,max_universe_of_infer_vars,max_universe_of_placeholders} from "../output/rustc_type_ir/src/universe";
import {ReVar,RePlaceholder,InferCtxtLike,Interner} from "../output/rustc_type_ir/src/universe.api";
import type {TypeVisitor} from "../output/rustc_type_ir/src/visit.visitor";

const root=join(import.meta.dir,"../compiler"),out=join(import.meta.dir,"../output");
const rel="rustc_type_ir/src/universe",cache="rustc_type_ir/src/data_structures/delayed_map";

test("specializations preserve both const flags and validate the cache, guards and fallback",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-universe-"));
  try{
    const [dep,,attr]=await passSources(dir),hash=join(dir,"rustc-hash-2.1.4");
    appendFileSync(join(dep,"src/macros.rs"),`
#[macro_export] macro_rules! debug {
  ($($t:tt)*) => { $crate::event!(target: module_path!(), $crate::Level::DEBUG, $($t)*) };
}`);
    await Bun.write(join(hash,"Cargo.toml"),'[package]\nname="rustc-hash"\nversion="2.1.4"\nedition="2021"\n');
    await Bun.write(join(hash,"src/lib.rs"),`use std::collections::{HashMap,HashSet};
      pub struct FxBuildHasher;
      pub type FxHashMap<K,V>=HashMap<K,V,FxBuildHasher>;
      pub type FxHashSet<V>=HashSet<V,FxBuildHasher>;`);
    const index=moduleIndex(root,dir,hostCfg(),new Map(),"../rust/library",[dep,hash,attr]);
    const file=join(root,rel+".rs"),dest=index.target(file),rs=readFileSync(file,"utf8");
    let table=readFileSync(join(out,cache+".ts"),"utf8");
    const run=(s:string)=>translate(s,dest,index.resolver(file,dest,d=>d===join(root,cache+".rs")?table:undefined,true));
    const ts=run(rs);
    expect(similarity(rs,ts)).toBeGreaterThanOrEqual(.6);
    expect(readFileSync(join(out,rel+".ts"),"utf8")).toEndWith(ts);
    for(const line of rs.match(/\/\/[^\n]*/g)??[])expect(ts).toContain(line);
    expect(run(rs.replaceAll("max_universe_inner","largest"))).toContain("return largest(infcx,t,false,true)");
    expect(run(rs.replace("512","65"))).toContain("DelayedSet.default(65)");
    expect(run(rs.replace("true, true>","false, false>"))).toContain("inner(infcx,t,false,false)");
    for(const [before,after] of [
      ["use crate::inherent::*","use crate::inherent::IntoKind"],
      ["VISIT_INFER &&","VISIT_PLACEHOLDER &&"],["&& t.has_infer()","|| t.has_infer()"],
      ["TypeVisitor<I> for","OtherVisitor<I> for"],["universe_of_ty(inf)","universe_of_const(inf)"],
      ["visit_with(&mut visitor)","visit_with(&mut another)"],
      ["self.cache.insert(t)","self.cache.contains(&t)"],["unwrap()","unwrap_or_default()"],
      ["shallow_resolve_region_var(var)","shallow_resolve_region_var(other)"],
      ["InferConst::Var","InferConst::Fresh"],["super_visit_with(self)","visit_with(self)"],
    ])expect(()=>run(rs.replace(before,after))).toThrow();
    table=table.replace("self.count += 1","self.count += 2");
    expect(()=>run(rs)).toThrow();
  }finally{rmSync(dir,{recursive:true,force:true});}
},60000);

test("follow resolved region IDs, preserve trace arguments and reject absent universes",()=>{
  let id=0,fail=false;
  const cx:InferCtxtLike<Interner>={
    deeply_resolve_ignoring_regions(t){return t},
    shallow_resolve_region_var(v){return {kind:()=>v===3?RePlaceholder({universe:12}):ReVar(v+7)}},
    universe_of_region(v){id=v;return Option<number>(fail?null:5)},
    universe_of_const(){throw Error("unexpected const")},
    universe_of_ty(){throw Error("unexpected type")}
  };
  const t={
    has_infer:()=>true,has_placeholders:()=>true,
    visit_with(v:TypeVisitor<Interner>){
      v.visit_region({kind:()=>ReVar(1)});
      v.visit_region({kind:()=>ReVar(3)});
      v.visit_region({kind:()=>RePlaceholder({universe:4})});
    }
  };
  const events:{pattern:string,args:unknown[]}[]=[],fields:string[]=[];
  const off=onSpan(e=>fields.push(e.field));
  captureDebug(events);
  try{
    expect(max_universe(cx,t)).toBe(12);
    expect(id).toBe(8);
    expect(fields).toEqual(["t","return"]);
    expect(events).toEqual([{pattern:"var {var:?} in universe {u:?}",args:[8,5]}]);
    expect(max_universe_of_infer_vars(cx,t)).toBe(5);
    expect(max_universe_of_placeholders(cx,t)).toBe(4);
    fail=true;
    expect(()=>max_universe(cx,t)).toThrow(/unwrap/);
  }finally{off();captureDebug();}
});

test("JIT and native visitor dispatch use the cold path after the actual cutoff",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-universe-aot-"));
  try{
    for(const path of [rel+".ts",rel+".api.ts","rustc_type_ir/src/visit.visitor.ts",cache+".ts"])
      expect(auditProbe(dir,"output/"+path).causes).toBe(0);
    const {causes,probe}=buildProbe(dir,"tests/universe-bounds-aot.ts");
    expect(causes).toBe(0);
    for(const entry of [[probe],[process.execPath,"tests/universe-bounds-aot.ts"]]){
      const run=Bun.spawnSync(entry);
      expect(run.exitCode).toBe(0);
      expect(run.stdout.toString().trim()).toBe("21 21 6\n0 1542 3");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},180000);
