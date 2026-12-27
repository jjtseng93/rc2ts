import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {configuredItems,hostCfg,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {sourceOptions} from "../src/source-options";
import {translate} from "../src/translate";
import {buildProbe} from "./native-audit";
import {Indices,List,U32,Iterator} from "../src/collections";
import {indexedConst} from "../src/indexed-const";
import {indexedConstTests} from "../src/indexed-const-tests";

test("index keys, borrowed ranges and fallible iterator maps stay checked",()=>{
  const v=Indices.with_capacity<number,number>(0,U32);
  expect(v.push(4)).toBe(0);
  expect(v.push(8)).toBe(1);
  expect(v.at(1)).toBe(8);
  expect(v.pop()).toBe(8);
  expect(()=>v.at(1)).toThrow();
  expect(()=>v.at(-1)).toThrow();
  expect(()=>U32.new(2**32)).toThrow();
  const it=new Iterator([0,2,4,6]).range(1,3);
  expect(it.next()).toBe(2);
  expect([...it]).toEqual([4]);
  expect(it.next()).toBeNull();
  expect(()=>new Iterator([0]).range(1,2)).toThrow();
  const v2=new List<[number,number]>([[1,2],[3,4]]);
  let seen=0;
  const checked=v2.iter().map_checked(([x,y])=>{
    seen++;return U32.new(x===1?y:2**32);
  });
  const cursor=checked[Symbol.iterator]();
  expect(seen).toBe(0);
  expect(cursor.next().value).toBe(2);
  expect(seen).toBe(1);
  expect(()=>cursor.next()).toThrow();
  expect(seen).toBe(2);
});

const client=`
import {VecGraph,Successors,Predecessors} from "./mod";
import {List,U32,Usize} from "@rc2ts/collections";
import * as graph from "../mod.traversal";
const input=new List<[number,number]>([[2,3],[1,3],[0,2],[0,1],[0,1],[3,0]]);
const g=VecGraph.new(5,input,U32,true);
if(g.num_nodes()!==5||g.num_edges()!==6)throw Error("bad sizes");
if(!Bun.deepEquals(g.successors(0).toArray(),[1,1,2]))throw Error("bad duplicate arcs");
if(!Bun.deepEquals(g.predecessors(3).toArray(),[1,2]))throw Error("bad reverse arcs");
const p=new Predecessors(g);
if(p.num_nodes()!==5||!Bun.deepEquals([...p.predecessors(1)],[0,0]))throw Error("bad predecessor dispatch");
const dfs=graph.depth_first_search(new Successors(g),0).collect();
if(!Bun.deepEquals(dfs,[0,2,3,1]))throw Error("bad DFS");
const empty=VecGraph.new(0,new List<[number,number]>(),Usize,false);
if(empty.num_nodes()!==0||empty.num_edges()!==0)throw Error("bad empty graph");
`;

test("translate generic indexed storage, const bool impls and both borrowed graph views",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-indexed-const-"));
  try{
    const root=join(import.meta.dir,"../compiler"),{targets}=sourceOptions(["--compiler-targets"]);
    const graph=join(root,"rustc_data_structures/src/graph"),file=join(graph,"vec_graph/mod.rs"),tests=join(graph,"vec_graph/tests.rs");
    const input=readFileSync(file,"utf8"),suite=readFileSync(tests,"utf8");
    let previous:string|undefined;
    for(const arch of ["arm64","x64"]){
      const out=join(dir,arch),cfg=hostCfg(arch);
      const index=moduleIndex(root,out,cfg,undefined,"../rust/library",undefined,undefined,undefined,undefined,targets);
      const seen=new Map<string,string>();
      const resolver=(file:string)=>index.resolver(file,index.target(file),dep=>seen.get(dep),true);
      for(const f of [join(graph,"iterate/mod.rs"),file,tests]){
        const source=readFileSync(f,"utf8"),target=index.target(f);
        const ts=translate(source,target,resolver(f));
        expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
        await Bun.write(target,ts);
        seen.set(f,ts);
      }
      await index.writePaths(seen);
      const mod=seen.get(file)!,cases=seen.get(tests)!;
      if(previous)expect(mod+cases).toBe(previous);
      previous=mod+cases;
      expect(mod).toContain("const BR extends bool = false");
      expect(mod).toContain("map_checked");
      expect(mod).toContain("this.self.successors(node).iter().cloned()");
      expect(mod).toContain("this.self.predecessors(node).iter().cloned()");
      expect(cases).toContain("new Successors(graph)");
      const other=join(index.target(file),"../client.ts");
      await Bun.write(other,client);
      for(const entry of [index.target(file),index.target(tests),other]){
        const {causes,probe,log}=buildProbe(dir,entry,join(out,"tsconfig.json"));
        expect(causes,log).toBe(0);
        for(const command of [[process.execPath,entry],[probe]]){
          const run=Bun.spawnSync(command,{cwd:out});
          expect(run.exitCode,run.stderr.toString()).toBe(0);
        }
      }
      const moduleResolver=resolver(file),testResolver=resolver(tests);
      const render=(text:string)=>indexedConst(configuredItems(rustTokens(text,"docs"),cfg).tokens,moduleResolver.recordIndex!);
      const renderTests=(text:string)=>indexedConstTests(configuredItems(rustTokens(text,"docs"),cfg).tokens,testResolver);
      const renamed=render(input.replaceAll("create_index","建立索引").replaceAll("sorted_edge_sources","來源")
        .replace("Pad out","📚 Pad out"));
      expect(renamed).toContain("function 建立索引");
      expect(renamed).toContain("來源.enumerate()");
      expect(renamed).toContain("📚 Pad out");
      for(const [a,b]of [
        ["rustc_index::","unresolved::"],["N: Idx + Ord","N: Idx"],[".sort();",".shuffle();"],
        ["(src, tgt)| (tgt, src)","(src, tgt)| (unknown, src)"],["(src, _)| src","(src, _)| unknown(src)"],
        ["source.plus(1)","source.plus(2)"],["&mut dyn Iterator","&dyn Iterator"],
        ["edge_targets.extend(associated_edge_targets);",""],["node_starts.push(index + offset);","break;"],
        ["self.successors(node).iter()","self.predecessors(node).iter()"],
      ]){
        expect(input).toContain(a);
        expect(render(input.replace(a,b)),b).toBeUndefined();
      }
      for(const [a,b]of [
        ["VecGraph<usize, true>","VecGraph<usize, false>"],["graph::depth_first_search","graph::other"],
        ["graph.successors(0)","graph.unverified(0)"],["VecGraph::new","VecGraph::unknown"],
      ]){
        expect(suite).toContain(a);
        expect(renderTests(suite.replace(a,b)),b).toBeUndefined();
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},180_000);
