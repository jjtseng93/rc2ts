import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {DenseBitSet,Flags,Stack,Lifo} from "../src/collections";
import {moduleIndex} from "../src/modules";
import {configuredItems,hostCfg,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {sourceOptions} from "../src/source-options";
import {translate} from "../src/translate";
import {traversal} from "../src/traversal";
import {buildProbe} from "./native-audit";

test("membership iteration, mutable frames, worklist and checked boolean vectors",()=>{
  const bits=DenseBitSet.new_empty(131);
  for(const k of [128,130,31,32,62,65,1,127,63,32])bits.insert(k);
  expect([...bits.iter()]).toEqual([1,31,32,62,63,65,127,128,130]);
  expect([...DenseBitSet.new_empty(0).iter()]).toEqual([]);
  const flags=Flags.from_elem_n<number,boolean>(true,8);
  flags.set(3,false);
  expect(flags.at(2)).toBeTrue();
  expect(flags.at(3)).toBeFalse();
  for(const n of [1.5,NaN,8,-1]){
    expect(()=>flags.at(n)).toThrow();expect(()=>flags.set(n,true)).toThrow();
  }
  const frames=Stack.of({offset:1});
  const current=frames.last_mut();
  current.offset++;
  frames.push({offset:3});frames.pop();
  expect(frames.last_mut()).toBe(current);
  expect(frames.pop()!.offset).toBe(2);
  expect(frames.pop()).toBeNull();
  expect(()=>frames.last_mut()).toThrow();
  const todo=Lifo.new<{id:number}>();
  todo.push({id:1});todo.push({id:2});
  expect(todo.pop()!.id).toBe(2);
  expect(todo.pop()!.id).toBe(1);
  expect(todo.pop()).toBeNull();
});

const client=`import {TestGraph} from "../tests";
import {DepthFirstSearch,post_order_from,post_order_from_to,reverse_post_order,TriColorDepthFirstSearch,CycleDetector} from "./mod";
import {fmt} from "@rc2ts/collections";
const g=TestGraph.new(0,[[0,1],[0,2],[1,3],[2,3]]);
const c=TestGraph.new(0,[[0,1],[0,2],[1,3],[2,3],[3,0]]);
const po=post_order_from(g,0);if(po.pop()!==0)throw Error("order");
const dfs=DepthFirstSearch.new(c).with_start_node(0);
if(dfs.next()!==0||dfs.next()!==2)throw Error("dfs");
if(!TriColorDepthFirstSearch.new(c).run_from_start(new CycleDetector()))throw Error("cycle");
if(TriColorDepthFirstSearch.new(g).run_from_start(new CycleDetector()))throw Error("acyclic");
const r=DepthFirstSearch.new(c).with_start_node(0).collect();
if(!Bun.deepEquals(r,[0,2,3,1]))throw Error("collect");
const z=DepthFirstSearch.new(c).with_start_node(0);
z.complete_search();
if(z.fmt(new fmt.Formatter())!=="{0, 1, 2, 3}")throw Error("format");
if(!Bun.deepEquals([...post_order_from(g,0)],[3,1,2,0]))throw Error("post");
if(!Bun.deepEquals([...reverse_post_order(g,0)],[0,2,1,3]))throw Error("reverse postorder");
if(!Bun.deepEquals([...post_order_from_to(g,0,3)],[1,2,0]))throw Error("early end");
if(!Bun.deepEquals([...post_order_from_to(g,0,0)],[]))throw Error("at end");
if(!z.visited(3)||!z.visited_set().contains(0))throw Error("membership");
`;

const custom=`import {TestGraph} from "../tests";
import {TriColorVisitor,TriColorDepthFirstSearch} from "./mod";
import {ControlFlow} from "@rc2ts/collections";
class Cut extends TriColorVisitor<TestGraph>{
  declare BreakVal: number;
  override node_settled(node:number):ControlFlow<this["BreakVal"]>{
    return node===1?ControlFlow.Break(node):ControlFlow.Continue();
  }
  override ignore_edge(_source:number,target:number){return target===2;}
}
const g=TestGraph.new(0,[[0,1],[0,2],[1,3],[2,3]]);
if(TriColorDepthFirstSearch.new(g).run_from(0,new Cut())!==1)throw Error("early return");
`;

test("translate generic graph loops, iterator and visitor impls and run real consumers",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-iterate-"));
  try{
    const root=join(import.meta.dir,"../compiler"),{targets}=sourceOptions(["--compiler-targets"]);
    const graph=join(root,"rustc_data_structures/src/graph"),file=join(graph,"iterate/mod.rs"),data=join(graph,"tests.rs");
    const source=readFileSync(file,"utf8");
    let previous:string|undefined;
    for(const arch of ["arm64","x64"]){
      const out=join(dir,arch),cfg=hostCfg(arch);
      const index=moduleIndex(root,out,cfg,undefined,"../rust/library",undefined,undefined,undefined,undefined,targets);
      const target=index.target(file),resolver=index.resolver(file,target,()=>undefined,true);
      const ts=translate(source,target,resolver);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      expect(ts).toContain("continue recurse;");
      expect(ts).toContain("frame.iter.by_ref()");
      expect(ts).toContain("visitor.node_settled(node)");
      expect(ts).toContain("this.self.graph.successors(node)");
      expect(ts).toContain("let root = this.self.graph.start_node()");
      expect(ts).toContain("export abstract class TriColorVisitor<G extends DirectedGraph>");
      if(previous)expect(ts).toBe(previous);
      previous=ts;
      const other=index.target(data),provider=translate(readFileSync(data,"utf8"),other,index.resolver(data,other,()=>undefined,true));
      await Bun.write(target,ts);await Bun.write(other,provider);
      await index.writePaths(new Map([[file,ts],[data,provider]]));
      for(const [name,body]of [["client",client],["custom",custom],["mod",""]]){
        const entry=join(target,"../"+name+".ts");
        if(body)await Bun.write(entry,body);
        const {causes,probe,log}=buildProbe(dir,entry,join(out,"tsconfig.json"));
        expect(causes,log).toBe(0);
        for(const cmd of [[process.execPath,entry],[probe]]){
          const run=Bun.spawnSync(cmd,{cwd:out});
          expect(run.exitCode,run.stderr.toString()).toBe(0);
        }
      }
      const render=(text:string)=>traversal(configuredItems(rustTokens(text,"docs"),cfg).tokens,resolver.recordIndex!);
      const renamed=render(source.replaceAll("CycleDetector","尋環").replaceAll("TriColorVisitor","訪客")
        .replaceAll("prior_status","先前狀態").replaceAll("recurse","下探").replace("Pushes another","🦀 Pushes another"));
      expect(renamed).toContain("class 尋環<G extends DirectedGraph> extends 訪客<G>");
      expect(renamed).toContain("switch (先前狀態)");
      expect(renamed).toContain("continue 下探");
      expect(renamed).toContain("🦀 Pushes another");
      for(const [a,b]of [
        ["std::ops::ControlFlow","std::ops::Range"],["rustc_index::bit_set","other::bit_set"],
        ["DenseBitSet::new_empty","DenseBitSet::new_filled"],["start_node: G::Node","start_node: G::Unknown"],
        ["continue 'recurse;","continue 'typo;"],["visited[node] = true","visited[node] = unknown"],
        ["visited: &mut IndexSlice","visited: &IndexSlice"],["frame.iter.by_ref()","frame.iter.into_iter()"],
        ["type Item = G::Node;","type Item = u32;"],["type BreakVal = ();","type BreakVal = i32;"],
        ["Event { node, becomes: Settled } =>","Event { node, becomes: Visited } =>"],
        ["self.stack.pop()?","self.stack.len()?"],["visitor.node_settled(node)","visitor.unverified(node)"],
        ["+ StartNode,","+ Unknown,"],["ControlFlow::Break(())","ControlFlow::Break(42)"],
      ]){
        expect(source).toContain(a);
        expect(render(source.replace(a,b)),b).toBeUndefined();
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},180_000);
