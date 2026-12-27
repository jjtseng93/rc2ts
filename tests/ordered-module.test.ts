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
import {newtype_index,type Index,Indices,Nullable,Buckets,BufferVec,Range,Intervals} from "../src/collections";
import {orderedModule} from "../src/ordered-module";
import {orderedTests} from "../src/ordered-tests";

test("private checked indices, independently cloned entries and reverse windows",()=>{
  type Step=Index<"Step">;
  const key=newtype_index<Step>(4);
  expect(key.ZERO).toBe(0 as Step);
  expect(()=>key.new(5)).toThrow();
  const data=Indices.from_fn_n<Step,number>(i=>i+1,4,key);
  expect(()=>Indices.from_fn_n<Step,number>(i=>i,5,key)).toThrow();
  const copy=data.clone();
  copy.set(key.ZERO,9);
  expect(data.at(key.ZERO)).toBe(1);
  expect([...copy.iter_enumerated()]).toEqual([[0 as Step,9],[1 as Step,2],[2 as Step,3],[3 as Step,4]]);
  const optional=Nullable.from_elem_n<number,number>(null,3);
  optional.set(1,0);
  expect([...optional.iter()]).toEqual([null,0,null]);
  expect(()=>optional.set(1,-1)).toThrow();
  expect(()=>optional.at(3)).toThrow();
  const buckets=Buckets.from_elem_n<number,number>(BufferVec.new<number>(),3);
  for(const n of [1,3,5])buckets.at(1).push(n);
  expect(buckets.at(2).is_empty()).toBe(true);
  expect([...buckets.at(1).array_windows().rev()]).toEqual([[3,5],[1,3]]);
  const rows=Intervals.from_elem<number,Range<number>>(Range(0,0),optional);
  rows.at(0).end++;
  expect(rows.at(1).end).toBe(0);
});

const client=`
import {TestGraph} from "../tests";
import {dominators} from "./mod";
const graph=TestGraph.new(0,[[0,1],[0,2],[1,3],[2,3],[3,4],[4,2]]);
const d=dominators(graph);
if(d.immediate_dominator(3)!==0||d.immediate_dominator(4)!==3||!d.dominates(3,4)||!d.is_reachable(2))throw Error("dominance");
`;
// Independent definition: removing a dominator blocks every path to a
// dominated vertex. Include unreachable vertices, cycles and duplicate arcs.
const oracle=`
import {TestGraph} from "../tests";
import {dominators} from "./mod";
for(let size=1;size<=7;size++)for(let seed=1;seed<=12;seed++){
 const start=seed%size;
 const edges:[number,number][]=[];
 for(let i=0;i<size;i++){
  edges.push([i,i]);
  for(let j=0;j<size;j++)if((seed*(i+3)+(j+4)*(i+2))%7<3)edges.push([i,j]);
 }
 const d=dominators(TestGraph.new(start,edges));
 for(let a=-1;a<size;a++){
  const reached=new Set<number>();
  if(start!==a)reached.add(start);
  for(const node of reached)for(const [from,to] of edges)if(from===node&&to!==a)reached.add(to);
  for(let b=0;b<size;b++){
   if(a<0?d.is_reachable(b)!==reached.has(b):d.dominates(a,b)===reached.has(b))throw Error([seed,size,a,b].join(","));
  }
 }
}
`;

test("translate the composite graph bound, ordered index and table-driven dominator queries",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-ordered-"));
  try{
    const root=join(import.meta.dir,"../compiler"),{targets}=sourceOptions(["--compiler-targets"]);
    const graph=join(root,"rustc_data_structures/src/graph"),file=join(graph,"dominators/mod.rs"),tests=join(graph,"dominators/tests.rs");
    const input=readFileSync(file,"utf8"),suite=readFileSync(tests,"utf8");
    let previous:string|undefined;
    for(const arch of ["arm64","x64"]){
      const out=join(dir,arch),cfg=hostCfg(arch);
      const index=moduleIndex(root,out,cfg,undefined,"../rust/library",undefined,undefined,undefined,undefined,targets);
      const seen=new Map<string,string>();
      const resolver=(file:string)=>index.resolver(file,index.target(file),dep=>seen.get(dep),true);
      for(const f of [join(graph,"tests.rs"),file,tests]){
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
      expect(mod).toContain("newtype_index<PreorderIndex>(0xFFFF_FF00)");
      expect(mod).not.toContain("export const PreorderIndex");
      expect(mod).toContain("frame.iter.by_ref()");
      expect(mod).toContain("stack.array_windows().rev()");
      expect(mod).toContain("graph.predecessors(pre_order_to_real.at(w))");
      expect(mod).toContain("continue recurse;");
      expect(cases).toContain("assert_eq(d.dominates(a, b), dominates(d, a, b));");
      const entry=join(index.target(file),"../client.ts"),reference=join(index.target(file),"../oracle.ts");
      await Bun.write(entry,client);
      await Bun.write(reference,oracle);
      const extra=Bun.spawnSync([process.execPath,reference],{cwd:out});
      expect(extra.exitCode,extra.stderr.toString()).toBe(0);
      for(const path of [index.target(file),index.target(tests),entry]){
        const {causes,probe,log}=buildProbe(dir,path,join(out,"tsconfig.json"));
        expect(causes,log).toBe(0);
        const js=Bun.spawnSync([process.execPath,path],{cwd:out}),native=Bun.spawnSync([probe],{cwd:out});
        expect(js.exitCode,js.stderr.toString()).toBe(0);
        expect(native.exitCode,native.stderr.toString()).toBe(0);
        expect(native.stdout.toString()).toBe(js.stdout.toString());
        if(path===index.target(tests))expect(js.stdout.toString().trim().split("\n")).toHaveLength(7);
      }
      const moduleResolver=resolver(file),testResolver=resolver(tests);
      const render=(text:string)=>orderedModule(configuredItems(rustTokens(text,"docs"),cfg).tokens,moduleResolver);
      const renderTests=(text:string)=>orderedTests(configuredItems(rustTokens(text,"docs"),cfg).tokens,testResolver);
      const renamed=render(input.replaceAll("compress","壓縮").replaceAll("reachable_vertices","可達數量")
        .replaceAll("recurse","遍歷").replace("[_; 8]","[_; 16]").replace("Linear-Time","🌳 Linear-Time"));
      expect(renamed).toContain("function 壓縮(");
      expect(renamed).toContain("let 可達數量");
      expect(renamed).toContain("continue 遍歷;");
      expect(renamed).toContain("smallvec.SmallVec<[PreorderIndex, 16]>");
      expect(renamed).toContain("🌳 Linear-Time");
      expect(renderTests(suite.replace("diamond","鑽石💎"))).toContain("鑽石💎");
      for(const [a,b]of [
        ["#[orderable]",""],["rustc_index::newtype_index!","other::newtype_index!"],
        ["use super::ControlFlowGraph","use super::Successors"],["std::convert::identity","other::identity"],
        ["IndexVec::from_elem_n(None","IndexVec::from_elem_n(false"],[".by_ref()",".unverified()"],
        ["graph.predecessors(","graph.unknown("],["let mut semi","let semi"],
        ["continue 'recurse;","continue 'missing;"],["smallvec::smallvec![v]","other::smallvec![v]"],
        ["Kind::Path => true","Kind::Unknown => true"],
      ]){
        expect(input).toContain(a);
        expect(render(input.replace(a,b)),b).toBeUndefined();
      }
      for(const [a,b]of [
        ["TestGraph::new","TestGraph::missing"],["graph.num_nodes()","graph.unknown()"],
        ["d.is_reachable(b)","d.unknown(b)"],["Some(0)","Some(false)"],["use super::*;","use wrong::*;"],
      ]){
        expect(suite).toContain(a);
        expect(renderTests(suite.replace(a,b)),b).toBeUndefined();
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},180_000);
