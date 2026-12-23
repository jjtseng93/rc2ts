import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {UnionFind} from "../output/rustc_data_structures/src/union_find";
import {empty,transitive} from "../output/rustc_data_structures/src/union_find/tests";
import {Indexed} from "../src/collections";
import {indexedRecords} from "../src/indexed-records";
import {moduleIndex} from "../src/modules";
import {configuredItems,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {buildProbe} from "./native-audit";

test("checked indexed assignment, scalar iteration and independent snapshots",()=>{
  const records=Indexed.from_fn_n(i=>({id:i,count:0}),4);
  const mapped=records.indices().map(i=>records.at(i).count);
  records.add(0,"count",1);
  const old=mapped.collect();
  records.add(0,"count",2);
  expect(old.raw).toEqual([1,0,0,0]);
  expect(records.at(0).count).toBe(3);
  expect(()=>records.add(0,"count",0xffff_ffff)).toThrow();
  expect(records.at(0).count).toBe(3);
  expect(()=>Indexed.from_fn_n(i=>i,0x1_0000_0000)).toThrow();
  for(const bad of [-1,4,1.5,NaN,0x1_0000_0000]){
    expect(()=>records.at(bad)).toThrow();
    expect(()=>old.at(bad)).toThrow();
  }
});

test("the upstream tests, rank ties, swaps and path compression agree",()=>{
  empty();
  transitive();
  const sets=UnionFind.new<number>(8);
  const before=sets.snapshot();
  expect(sets.unify(5,7)).toBe(5);
  expect(sets.unify(0,1)).toBe(0);
  expect(sets.unify(1,7)).toBe(0);
  expect(sets.unify(3,5)).toBe(0);
  expect(sets.unify(5,3)).toBe(0);
  expect(sets.unify(0,6)).toBe(0);
  expect(before.raw).toEqual([0,1,2,3,4,5,6,7]);
  expect(sets.snapshot().raw).toEqual([0,0,2,0,4,0,0,0]);
  expect(()=>sets.find(-1)).toThrow();
  expect(()=>sets.find(8)).toThrow();
  expect(UnionFind.new<number>(0).snapshot().raw).toEqual([]);
});

test("indexed operations follow the provider and preserve renamed bindings",()=>{
  const root=join(import.meta.dir,"../compiler"),dir=mkdtempSync(join(tmpdir(),"indexed-"));
  try{
    const idx=moduleIndex(root,dir,undefined,undefined,undefined,undefined,undefined,undefined,undefined,{tests:true});
    const file=join(root,"rustc_data_structures/src/union_find.rs"),tests=file.slice(0,-3)+"/tests.rs";
    const src=readFileSync(file,"utf8"),suite=readFileSync(tests,"utf8"),target=idx.target(file);
    const resolver=idx.resolver(file,target,()=>undefined,true),scope=resolver.recordIndex!().scope;
    const ts=translate(src,target,resolver);
    const bind=idx.resolver(tests,idx.target(tests),dep=>dep===file?ts:undefined,true);
    const rendered=translate(suite,idx.target(tests),bind);
    expect(similarity(src,ts)).toBeGreaterThanOrEqual(.6);
    expect(similarity(suite,rendered)).toBeGreaterThanOrEqual(.6);
    expect(ts).toContain("let parent_parent = self.table.at(parent).parent;");
    expect(rendered).toContain("assert_ne(sets.find(3), sets.find(4));");
    const render=(rs:string)=>indexedRecords(configuredItems(rustTokens(rs,"docs"),resolver.cfg!).tokens,resolver);
    const check=(rs:string)=>indexedRecords(rustTokens(rs,"docs"),bind);
    const renamed=render(src.replaceAll(/\bfind\b/g,"搜尋").replaceAll("parent_parent","上一層")
      .replace("Loop until","🌳 Loop until"));
    expect(renamed).toContain("let 上一層 = self.table.at(parent).parent;");
    expect(renamed).toContain("self.搜尋($a)");
    expect(renamed).toContain("// 🌳 Loop until");
    expect(render(src.replace("parent: key","parent: num_keys"))).toBeUndefined();
    expect(render(src.replace("Ordering::Equal","Ordering::Less"))).toBeUndefined();
    expect(render(src.replace("rank += 1","rank += 4294967296"))).toBeUndefined();
    expect(render(src.replace("self.table[b].parent = a","self.table[b].parent = self.table[b].rank"))).toBeUndefined();
    expect(check(suite.replaceAll("u32","usize"))).toContain(".new<usize>(10)");
    expect(check(suite.replace("u32","u64"))).toBeUndefined();
    expect(check(suite.replace("find(i)","find(i,i)"))).toBeUndefined();
    expect(check(suite.replace("1..10","1..4294967296"))).toBeUndefined();
    expect(indexedRecords(rustTokens(suite),idx.resolver(tests,idx.target(tests),()=>undefined,true))).toBeUndefined();
    const vector=scope.find(["IndexVec"])!,slice=vector.owner.find(["IndexSlice"])!;
    for(const [owner,op] of [[vector,"from_fn_n"],[slice,"index_mut"],[slice,"indices"]] as const){
      const impl=owner.owner.source().implementations.find(d=>d.row.includes(op))!;
      const original=impl.row;
      impl.row=original.map(t=>t===op?"編號":t);
      expect(render(src)).toBeUndefined();
      impl.row=original;
    }
    const ops=vector.owner.source().implementations.find(d=>d.row.includes("deref"))!;
    const previous=ops.row;
    ops.row=previous.slice(0,previous.indexOf("{")+1).concat("}");
    expect(render(src)).toBeUndefined();
    ops.row=previous;
    expect(render(src)).toBe(ts);
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

test("native indexed calls and snapshots match JIT with zero causes",()=>{
  const dir=mkdtempSync(join(tmpdir(),"indexed-aot-"));
  try{
    const entry=join(import.meta.dir,"indexed-records-aot.ts");
    const {probe,causes,log}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,entry],[probe]]){
      const run=Bun.spawnSync(cmd);
      expect(run.exitCode,run.stderr.toString()).toBe(0);
      expect(run.stdout.toString()).toBe("0,0,0,0,0,5,6,7\n");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);
