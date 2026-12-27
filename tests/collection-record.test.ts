import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {FxHashMap,max,usize} from "../src/collections";
import {collectionRecord} from "../src/collection-record";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {sourceOptions} from "../src/source-options";
import {translate} from "../src/translate";
import {buildProbe} from "./native-audit";

test("map entries retain insertion order, duplicates, empty defaults and independent iterators",()=>{
  const map=FxHashMap.default<number, number[]>();
  const bucket=map.entry(7).or_default();
  expect(map.entry(7).or_default()).toBe(bucket);
  expect(map.entry(8).or_default()).not.toBe(bucket);
  for(const value of [0,9,9,2])bucket.push(value);
  const iter=map.index(7).iter().cloned();
  expect(iter.next()).toBe(0);
  expect([...iter]).toEqual([9,9,2]);
  expect(iter.next()).toBeNull();
  expect([...bucket.iter()]).toEqual([0,9,9,2]);
  expect(map.index(8).iter().next()).toBeNull();
  expect(()=>map.index(10)).toThrow();
  for(const bad of [-1,1.5,NaN,Number.MAX_SAFE_INTEGER+1]){
    expect(()=>map.entry(bad)).toThrow();
    expect(()=>usize(bad)).toThrow();
    expect(()=>max(2,bad)).toThrow();
  }
});

const client=`import {TestGraph} from "./tests";
const g=TestGraph.new(2,[[0,1],[1,3],[1,3],[1,4],[2,2]]);
if(g.num_nodes()!==5||g.start_node()!==2)throw Error("counts");
const iter=g.successors(1);
if(iter.next()!==3||iter.next()!==3||iter.next()!==4||iter.next()!==null)throw Error("successors");
if(g.predecessors(4).next()!==1||g.predecessors(0).next()!==null)throw Error("predecessors");
const empty=TestGraph.new(3,[]);
if(empty.num_nodes()!==4||empty.successors(3).next()!==null)throw Error("empty");`;

test("translate a record with matching field and method names and run its actual consumers",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-map-"));
  try{
    const root=join(import.meta.dir,"../compiler"),{targets}=sourceOptions(["--compiler-targets"]);
    const file=join(root,"rustc_data_structures/src/graph/tests.rs"),source=readFileSync(file,"utf8");
    let previous:string|undefined;
    for(const arch of ["arm64","x64"]){
      const out=join(dir,arch),cfg=hostCfg(arch);
      const index=moduleIndex(root,out,cfg,undefined,"../rust/library",undefined,undefined,undefined,undefined,targets);
      const target=index.target(file),resolver=index.resolver(file,target,()=>undefined,true);
      const ts=translate(source,target,resolver);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      expect(ts).toContain("graph.successors.entry(source).or_default().push(target)");
      expect(ts).toContain("this.self.predecessors.index(node).iter().cloned()");
      if(previous)expect(ts).toBe(previous);
      previous=ts;
      await Bun.write(target,ts);
      await index.writePaths(new Map([[file,ts]]));
      const contract=readFileSync(join(target,"../@tests.d.ts"),"utf8");
      expect(contract).toContain("interface Successors extends DirectedGraph");
      expect(contract).not.toContain("iter_nodes");
      const path=join(target,"../client.ts");
      await Bun.write(path,client);
      for(const entry of [target,path]){
        const {causes,probe,log}=buildProbe(dir,entry,join(out,"tsconfig.json"));
        expect(causes,log).toBe(0);
        for(const cmd of [[process.execPath,entry],[probe]]){
          const run=Bun.spawnSync(cmd,{cwd:out});
          expect(run.exitCode,run.stderr.toString()).toBe(0);
        }
      }
      const render=(text:string)=>collectionRecord(rustTokens(text,"docs"),resolver.recordIndex!);
      const renamed=render(source.replaceAll("edges","連線").replaceAll("target","目的").replace("for node","// 🦀\n        for node"));
      expect(renamed).toContain("graph.successors.entry(source).or_default().push(目的)");
      expect(renamed).toContain("// 🦀");
      for(const [a,b] of [
        ["std::cmp::max","std::cmp::min"],["crate::fx::FxHashMap","other::FxHashMap"],["use super::*;",""],
        ["type Node = usize;","type Node = i32;"],["type Node = usize;",""],["fn successors","fn unknown"],
        ["edges: &[(usize, usize)]","edges: &[(usize, u32)]"],["for &(source, target)","for &(target, target)"],
        ["or_default()","or_insert(0)"],[".push(target)",".clear()"],["source + 1","other + 1"],
        ["for node in 0..graph.num_nodes {","for node in 0..graph.num_nodes { graph.num_nodes = 0;"],
        ["self.predecessors[&node]","self.start_node[&node]"],[".cloned()",".rev()"],
        ["impl StartNode","impl DirectedGraph"],["fn num_nodes(&self) -> usize","fn num_nodes(&self) -> u32"],
      ]){
        expect(source).toContain(a);
        expect(render(source.replace(a,b)),b).toBeUndefined();
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);
