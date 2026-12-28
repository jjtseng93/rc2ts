import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {sourceOptions} from "../src/source-options";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";
import {IntervalSet,SparseIntervalMatrix} from "../output/rustc_index/src/interval";
import {Bound,RangeBounds,inclusive,range} from "../output/rustc_index/src/interval.api";

const root=join(import.meta.dir,"../compiler"),relative="rustc_index/src/interval";
test("range client uses verified scalar indices, bounds and the actual parent implementation",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-range-"));
  try{
    const {targets}=sourceOptions(["--compiler-targets"]);
    const index=moduleIndex(root,dir,hostCfg(),new Map(),"../rust/library",[],undefined,undefined,undefined,targets);
    const file=join(root,relative,"tests.rs"),dest=index.target(file);
    const table=join(root,relative+".rs"),target=index.target(table);
    const provider=readFileSync(table,"utf8");
    const project=(s:string)=>translate(s,target,index.resolver(table,target,()=>undefined,true));
    const translated=project(provider);
    expect(similarity(provider,translated)).toBeGreaterThanOrEqual(.6);
    expect(readFileSync(join(import.meta.dir,"../output",relative+".ts"),"utf8")).toEndWith(translated);
    await index.writePaths(new Map([[table,translated]]),true);
    const paths=JSON.parse(readFileSync(join(dir,"tsconfig.json"),"utf8")).compilerOptions.paths;
    expect(paths["@rc2ts/collections/range"][0]).toEndWith("/src/collection-range.ts");
    expect(paths["@rc2ts/collections"]).toBeUndefined();
    for(const line of provider.match(/\/\/[^\n]*/g)??[])expect(translated).toContain(line);
    const resolver=index.resolver(file,dest,dep=>dep===table?translated:undefined,true);
    const run=(s:string)=>translate(s,dest,resolver);
    const suite=readFileSync(file,"utf8"),ts=run(suite);
    expect(similarity(suite,ts)).toBeGreaterThanOrEqual(.6);
    expect(readFileSync(join(import.meta.dir,"../output",relative,"tests.ts"),"utf8")).toEndWith(ts);
    expect(run(suite.replaceAll("9837","9042").replaceAll("insert_collapses","collapse")))
      .toContain("inclusive(9831, 9042)");
    for(const [before,after] of [["0u32","0i32"],["insert_range(43","remove_range(43"],
      ["0..=30","0..=-1"],["set.map","set.domain"],["assert!","debug_assert!"]]){
      expect(()=>run(suite.replace(before,after))).toThrow();
    }
    expect(project(provider.replaceAll("prev_end","previous_end"))).toContain("previous_end");
    for(const [before,after] of [["prev_end + 1 >= start","prev_end >= start"],["self.map.drain","self.map.remove"],
      ["self.ensure_row(write);","self.ensure_row(read);"],["self.rows.pick2_mut","self.rows.pick3_mut"],
      ["did_insert |=", "did_insert ="],["#[derive(Clone)]","#[derive(Debug)]"],["domain.checked_sub(1)","domain.checked_sub(2)"],["[(u32, u32); 2]","[(u32, u64); 2]"]]){
      expect(()=>project(provider.replace(before,after))).toThrow();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("ordered pairs agree with a dense reference across merges and open ends",()=>{
  const s=IntervalSet.new(100),dense=new Set<number>();
  for(let i=0;i<50;i++){
    const a=i*41%87,b=a+i%9;
    const previous=dense.size;
    for(let j=a;j<b;j++)dense.add(j);
    expect(s.insert_range(range(a,b))).toBe(previous!==dense.size);
    expect(s.iter().collect()).toEqual([...dense].sort((a,b)=>a-b));
    expect(s.last_set_in(range(undefined,b))).toBe([...dense].filter(x=>x<b).sort((a,b)=>b-a)[0]??null);
  }
  const gap=IntervalSet.new(10);
  expect(gap.insert_range(range(0,0))).toBe(false);
  expect(gap.insert_range(new RangeBounds(3,8,Bound.Excluded,Bound.Excluded))).toBe(true);
  expect(gap.iter().collect()).toEqual([4,5,6,7]);
  expect(gap.insert_range(inclusive(8,9))).toBe(true);
  expect(gap.last_set_in(range(9))).toBe(9);
  expect(IntervalSet.new(0).last_set_in(range())).toBeNull();
  expect(()=>IntervalSet.new(1).insert(1)).toThrow();
  expect(()=>range(-1,5)).toThrow();
});

test("native range suite and consumers execute all original assertions",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-range-aot-"));
  try{
    for(const suffix of [".api.ts",".ts","/tests.ts"])
      expect(auditProbe(dir,"output/"+relative+suffix).causes).toBe(0);
    const {causes,probe}=buildProbe(dir,"tests/range-set-aot.ts");
    expect(causes).toBe(0);
    for(const entry of [[probe],[process.execPath,"tests/range-set-aot.ts"]]){
      const run=Bun.spawnSync(entry);
      expect(run.exitCode).toBe(0);
      expect(run.stdout.toString().trim()).toBe("true false false true\n10 19 18\ntrue false false 20 true\nfalse false true true 5\n35\n4");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("row growth borrows distinct sets and keeps same-row and absent-row fast paths",()=>{
  const m=SparseIntervalMatrix.new(16);
  expect(m.union_rows(5,5)).toBe(false);
  expect(m.union_rows(3,1)).toBe(false);
  expect(m.rows()).toEqual([]);
  m.insert(2,1);m.insert(2,3);
  expect(m.rows()).toEqual([0,1,2]);
  expect(m.disjoint_rows(2,4)).toBe(true);
  expect(m.row(0)?.is_empty()).toBe(true);
  // Upstream swaps maps for an input with more intervals, then returns
  // whether reinserting the old destination changed that copy.
  expect(m.union_rows(2,4)).toBe(false);
  m.append(2,4);
  expect(m.row(4)?.contains(4)).toBe(false);
  expect(m.disjoint_rows(4,2)).toBe(false);
  expect(m.union_rows(2,4)).toBe(true);
  expect(m.union_rows(2,4)).toBe(false);
  expect(m.row(4)?.contains(4)).toBe(true);
  expect(()=>m.append(4,0)).toThrow();
  expect(()=>m.union_row(0,IntervalSet.new(15))).toThrow();
  expect(()=>m.rows_.pick2_mut(0,0)).toThrow();
  expect(()=>m.rows_.pick2_mut(0,9)).toThrow();
});

test("set queries preserve holes, empty domains and clone isolation",()=>{
  for(let a=0;a<16;a++){
    const x=IntervalSet.new(4);
    for(let i=0;i<4;i++)if(a>>i&1)x.append(i);
    expect(x.first_unset_in(range())).toBe([0,1,2,3].find(i=>!(a>>i&1))??null);
    for(let b=0;b<16;b++){
      const y=IntervalSet.new(4);
      for(let i=0;i<4;i++)if(b>>i&1)y.insert(i);
      expect(x.disjoint(y)).toBe(!(a&b));
      expect(x.superset(y)).toBe((a&b)===b);
      const z=x.clone();
      z.union(y);
      expect(z.iter().collect()).toEqual([0,1,2,3].filter(i=>(a|b)>>i&1));
      expect(x.iter().collect()).toEqual([0,1,2,3].filter(i=>a>>i&1));
    }
  }
  const empty=IntervalSet.new(0);
  empty.insert_all();
  expect(empty.is_empty()).toBe(true);
  expect(empty.intersects_range(range())).toBe(false);
});
