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
import {TransitiveRelationBuilder as Builder} from "../output/rustc_data_structures/src/transitive_relation";
import {BitMatrix} from "../output/rustc_index/src/bit_set.matrix";
const root=join(import.meta.dir,"../compiler"),relative="rustc_data_structures/src/transitive_relation";
test("graph client validates both impl blocks, derives and scalar examples",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-edge-"));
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
    expect(paths["@rc2ts/collections/edge"][0]).toEndWith("/src/collection-edges.ts");
    expect(paths["@rc2ts/collections/word"][0]).toEndWith("/src/collection-bits.ts");
    expect(paths["@rc2ts/collections"]).toBeUndefined();
    for(const line of provider.match(/\/\/[^\n]*/g)??[])expect(translated).toContain(line);
    const resolver=index.resolver(file,dest,dep=>dep===table?translated:undefined,true);
    const run=(s:string)=>translate(s,dest,resolver);
    const suite=readFileSync(file,"utf8"),ts=run(suite);
    expect(similarity(suite,ts)).toBeGreaterThanOrEqual(.6);
    expect(readFileSync(join(import.meta.dir,"../output",relative,"tests.ts"),"utf8")).toEndWith(ts);
    expect(run(suite.replaceAll('"tcx"','"😎"').replaceAll("mubs_triangle","triangle"))).toContain('"😎"');
    for(const [before,after] of [["relation.add","relation.remove"],["relation.contains","relation.query"],
      ["assert!","debug_assert!"],['"a", "b"','"a", 4'],["self.parents","self.reachable_from"]]){
      expect(()=>run(suite.replace(before,after))).toThrow();
    }
    expect(project(provider.replaceAll("pare_down","reduce_pairs"))).toContain("function reduce_pairs(");
    for(const [before,after] of [["changed |= matrix.insert","changed = matrix.insert"],
      ["edge.target.0, edge.source.0","edge.source.0, edge.target.0"],
      ["#[derive(Clone, Debug)]","#[derive(Debug)]"],["candidates.reverse();",""],
      ["op(&self.closure)","op(&self.builder)"],["use crate::frozen::Frozen","use crate::fx::Frozen"],
      ["dead += 1;","dead += 2;"]]){
      expect(provider).toContain(before);
      expect(()=>project(provider.replace(before,after))).toThrow();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("u64 words preserve high bits, sparse boundaries, row alias and clone isolation",()=>{
  const m=BitMatrix.new(3,133);
  for(const col of [0,32,63,64,65,127,132]){
    expect(m.insert(0,col)).toBe(true);
    expect(m.insert(0,col)).toBe(false);
  }
  expect(m.union_rows(0,0)).toBe(false);
  expect(m.union_rows(0,1)).toBe(true);
  expect(m.union_rows(0,1)).toBe(false);
  const clone=m.clone();
  clone.insert(1,94);
  expect(m.contains(1,94)).toBe(false);
  expect(clone.contains(1,94)).toBe(true);
  const cols=[0,32,63,64,65,127,132];
  expect(m.intersect_rows(0,1)).toEqual(cols);
  const it=m.iter(1);
  for(const c of cols)expect(it.next()).toBe(c);
  expect(it.next()).toBeNull();
  expect(m.iter(2).next()).toBeNull();
  expect(()=>m.insert(3,0)).toThrow();
  expect(()=>m.contains(0,-1)).toThrow();
  expect(()=>m.contains(1,133)).toThrow();
});

test("ordered interned keys, duplicate edges, failed maps and immutable snapshots",()=>{
  const builder=Builder.default<string>();
  builder.add("🌸","a");builder.add("🌸","a");builder.add("a","b");builder.add("b","a");
  const r=builder.freeze();
  builder.add("b","c");
  expect([...r.elements()]).toEqual(["🌸","a","b"]);
  expect(r.is_empty()).toBe(false);
  expect(r.base_edges()).toHaveLength(3);
  expect(r.clone().contains("a","c")).toBe(false);
  expect(builder.freeze().contains("a","c")).toBe(true);
  expect(r.parents("🌸")).toEqual(["a"]);
  expect(r.minimal_scc_representative("b")).toBe("a");
  expect(r.minimal_scc_representative("unknown")).toBe("unknown");
  expect(r.reachable_from("unknown")).toEqual([]);
  const calls:string[]=[];
  expect(r.maybe_map(s=>{calls.push(s);return s==="a"?null:s;})).toBeNull();
  expect(calls).toEqual(["🌸","a"]);
  expect([...r.maybe_map(s=>s.length)!.elements()]).toEqual([2,1]);
  expect(()=>Builder.default<object>().add({},{})).toThrow();
});

test("native matrix, builder and all scalar examples run on real frozen graphs",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-edge-aot-"));
  try{
    for(const suffix of [".api.ts",".ts","/tests.ts"])
      expect(auditProbe(dir,"output/"+relative+suffix).causes).toBe(0);
    for(const suffix of [".api.ts",".matrix.ts"])
      expect(auditProbe(dir,"output/rustc_index/src/bit_set"+suffix).causes).toBe(0);
    const {causes,probe}=buildProbe(dir,"tests/edge-tables-aot.ts");
    expect(causes).toBe(0);
    for(const entry of [[probe],[process.execPath,"tests/edge-tables-aot.ts"]]){
      const run=Bun.spawnSync(entry);
      expect(run.exitCode).toBe(0);
      expect(run.stdout.toString().trim()).toBe("true\nfalse 5 true false 😎\n😎 c 😎,c\na 4 😎 3\ntrue 65 131 false");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},180000);
