import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";
import {solverRegistry} from "./type-folder-fixture";
import {HashMap} from "../src/linked";
const root=join(import.meta.dir,"../compiler"),out=join(import.meta.dir,"../output");
const base="rustc_type_ir/src/search_graph",rel=base+"/stack";

import {Stack,StackDepth,required_depth,type StackEntry} from "../output/rustc_type_ir/src/search_graph/stack";
import {AvailableDepth,CycleHeads,PathKind} from "../output/rustc_type_ir/src/search_graph/stack.inputs";
import type {Cx} from "../output/rustc_type_ir/src/search_graph/mod.solver";

test("the stack verifies its macro, deref borrows, iterator order and depth arithmetic",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-stack-"));
  try{
    const libs=await solverRegistry(dir),cfg=hostCfg();
    const file=join(root,rel+".rs"),source=readFileSync(file,"utf8");
    const index=moduleIndex(root,dir,cfg,new Map(),"../rust/library",libs);
    const dest=index.target(file),resolver=index.resolver(file,dest,()=>undefined,true);
    const run=(s:string)=>translate(s,dest,resolver),ts=run(source);
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
    for(const line of source.match(/\/\/[^\n]*/g)??[])expect(ts).toContain(line);
    expect(readFileSync(join(out,rel+".ts"),"utf8")).toEndWith(ts);
    expect(run(source.replaceAll("min_reached_available_depth","lowest_depth"))).toContain("self.lowest_depth._0");
    expect(run(source.replaceAll("StackEntry","PendingGoal"))).toContain("interface PendingGoal");
    for(const [from,to] of [
      ["#[orderable]",""],["derive_where(Default","derive_where(Debug"],["&mut self.entries[idx]","&self.entries[idx]"],
      ["last_mut()","last()"],["head.index() + 1","head.index()"],["self.available_depth.0 -","self.available_depth.0 +"],
      ["self.entries.push(entry)","self.entries.push(other)"],["debug_assertions","test"],["{entry:?}","{other:?}"],
      ["e.input == input","e.input != input"],["Index<StackDepth>","Index<usize>"],[".find(",".rfind("]
    ]){
      expect(source).toContain(from);expect(()=>run(source.replace(from,to)),to).toThrow();
    }
    const owner=resolver.recordIndex!().scope.parent!()!;
    const kind=owner.source().items.get("PathKind")!;
    expect(similarity(kind.row.join(" "),readFileSync(join(out,base,"mod.path.ts"),"utf8"))).toBeGreaterThanOrEqual(.6);
    cfg.delete("debug_assertions");
    const release=moduleIndex(root,join(dir,"release"),cfg,new Map(),"../rust/library",libs);
    const target=release.target(file);
    expect(translate(source,target,release.resolver(file,target,()=>undefined,true))).toEqual(ts);
    await release.writePaths(new Map([[file,ts]]),true);
    expect(readFileSync(target.replace(/\.ts$/,".inputs.ts"),"utf8")).toContain("debug_assertions: false");
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("index bounds and mutable aliases agree with the indexed vector",()=>{
  const stack=Stack.default<Cx>();
  expect(stack.last_mut()).toBeNull();
  expect(()=>stack.pop()).toThrow("unwrap");
  expect(()=>stack.index(0)).toThrow();
  expect(()=>StackDepth.new(0xffff_ff01)).toThrow();
  expect(StackDepth.new(0xffff_ff00)).toBe(0xffff_ff00);
  const goal:StackEntry<Cx>={
    input:"🦀",step_kind_from_parent:PathKind.Unknown,available_depth:new AvailableDepth(1),
    min_reached_available_depth:new AvailableDepth(1),provisional_result:false,heads:new CycleHeads(),
    encountered_overflow:false,usages:null,candidate_usages:null,nested_goals:{nested_goals:HashMap.default()}
  };
  stack.push(goal);
  expect(stack.last_mut_with_index()!._1).toBe(goal);
  expect(stack.last_mut()!.provisional_result).toBe(false);
  expect(()=>stack.push({...goal})).toThrow("🦀");
  expect(stack.len()).toBe(1);
  expect(()=>stack.index(-1)).toThrow();
  expect(()=>stack.cycle_step_kinds(1)).toThrow();
  expect([...stack.cycle_step_kinds(0)]).toEqual([]);
  expect(stack.find("🦀")).toBe(0);
  expect(required_depth(goal)).toBe(0);
  goal.min_reached_available_depth=new AvailableDepth(2);
  expect(()=>required_depth(goal)).toThrow();
  expect(stack.pop()).toBe(goal);
});

test("JIT and Native AOT move a popped result into the real tracked cache",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-stack-aot-"));
  try{
    for(const name of ["stack","stack.inputs","mod.path"]){
      const r=auditProbe(dir,join(out,base,name+".ts"));expect(r.causes,r.log).toBe(0);
    }
    const entry=join(import.meta.dir,"type-folder-stack-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const command of [[process.execPath,entry],[probe]]){
      const r=Bun.spawnSync(command);
      expect(r.exitCode,r.stderr.toString()).toBe(0);
      expect(r.stdout.toString().trim().split("\n")).toEqual([
        "true true true 0","0 true 1 4","2 2 目標🦀 5","4","6","2","0","2","目標🦀 9 2","true 2"
      ]);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);
