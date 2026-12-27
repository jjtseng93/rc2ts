import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {DenseBitSet,Iterator,Slots} from "../src/collections";
import {moduleIndex} from "../src/modules";
import {reductions} from "../src/reduction-module";
import {configuredItems,hostCfg,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {sourceOptions} from "../src/source-options";
import {translate} from "../src/translate";
import {buildProbe} from "./native-audit";

test("filled domains trim excess bits and report only real removals",()=>{
  for(const n of [0,1,31,32,33,63,64,65,129]){
    const set=DenseBitSet.new_filled<number>(n);
    expect(set.count()).toBe(n);
    expect([...set.iter()]).toEqual(Array.from({length:n},(_,i)=>i));
    expect(set.is_empty()).toBe(n===0);
    for(let i=n-1;i>=0;i--){
      expect(set.remove(i)).toBeTrue();
      expect(set.remove(i)).toBeFalse();
    }
    expect(set.is_empty()).toBeTrue();
    expect(()=>set.remove(-1)).toThrow();
    expect(()=>set.remove(n)).toThrow();
  }
});
test("option moves clear one slot and partial reductions stop on unwind",()=>{
  const v=Slots.from_elem_n<number,{label:string}>(null,2),record={label:"⚙️"};
  v.set(1,record);expect(v.take(0)).toBeNull();
  expect(v.take(1)).toBe(record);expect(v.take(1)).toBeNull();
  expect(()=>v.take(2)).toThrow();
  const xs=new Iterator<number>([1,2,3,4]);
  expect(()=>xs.reduce(()=>{throw Error("stop");})).toThrow("stop");
  expect(xs.next()).toBe(3);
  expect(xs.reduce((a,b)=>a+b)).toBe(4);
  expect(xs.reduce((a,b)=>a+b)).toBeNull();
});

const client=`
import { Iterator, List, U32, assert } from "@rc2ts/collections";
import { VecGraph, Successors } from "rustc_data_structures::graph::vec_graph";
import { node_flow_data_for_balanced_graph as flow, make_node_counters as counters } from "./rustc_mir_transform/src/coverage/counters/node_flow";
import { example_driver } from "./rustc_mir_transform/src/coverage/counters/node_flow/tests";
import { Op } from "@/rustc_middle/mir/coverage/indexed";
example_driver();
const cycle=VecGraph.new(4,new List<[number,number]>([[0,1],[1,2],[2,3],[3,0]]),U32,false);
const data=flow(new Successors(cycle));
assert(Bun.deepEquals(data.supernodes,[0,1,2,3]));
assert(Bun.deepEquals(data.succ_supernodes,[1,2,3,0]));
for (const priority of [[0,1,2,3],[2,0,3,1],[3,1,0,2]]) {
    const rows=counters(data,priority).counter_terms;
    for(let i=0;i<4;i++){
        const row=rows.at(i);
        assert(row.length===1&&row[0].node===priority[3]&&row[0].op===Op.Add);
    }
}
try{counters(data,[0,1,0]);throw Error("missing panic");}catch(err){assert(String(err).includes("node has already been visited: 0"));}
try{counters(data,[0,2]);throw Error("missing panic");}catch(err){assert(String(err).includes("[1, 3]"));}
try{counters(data,[4]);throw Error("missing panic");}catch(err){assert(String(err).includes("bit index out of bounds"));}
try{flow(new Successors(VecGraph.new(1,new List<[number,number]>(),U32,false)));throw Error("missing panic");}catch(err){assert(String(err).includes("out-edge"));}
const order:number[]=[];
class Override extends Successors<number> {
    iter_nodes(){return [1,0];}
    successors(node:number){order.push(node);return new Iterator([node]);}
}
const custom=flow(new Override(VecGraph.new(2,new List<[number,number]>([[0,1],[1,0]]),U32,false)));
assert(Bun.deepEquals(order,[1,0]));
assert(Bun.deepEquals(custom.succ_supernodes,[1,0]));
`;

test("balanced graph reduction, indexed counter rows and the upstream formatter",async()=>{
  const temp=mkdtempSync(join(tmpdir(),"rc2ts-reduction-"));
  try{
    const root=join(import.meta.dir,"../compiler"),{targets}=sourceOptions(["--compiler-targets"]);
    const structures=join(root,"rustc_data_structures/src"),base=join(root,"rustc_mir_transform/src/coverage/counters/node_flow");
    const module=base+".rs",suite=join(base,"tests.rs");
    const rs=readFileSync(module,"utf8"),cases=readFileSync(suite,"utf8");
    let previous:string|undefined;
    for(const arch of ["arm64","x64"]){
      const out=join(temp,arch),cfg=hostCfg(arch);
      const idx=moduleIndex(root,out,cfg,undefined,"../rust/library",undefined,undefined,undefined,undefined,targets);
      const files=new Map<string,string>();
      const resolver=(file:string)=>idx.resolver(file,idx.target(file),dep=>files.get(dep),true);
      for(const f of [join(structures,"union_find.rs"),join(structures,"graph/vec_graph/mod.rs"),module,suite]){
        const src=readFileSync(f,"utf8"),target=idx.target(f),ts=translate(src,target,resolver(f));
        expect(similarity(src,ts),f).toBeGreaterThanOrEqual(.6);
        await Bun.write(target,ts);files.set(f,ts);
      }
      await idx.writePaths(files);
      const result=files.get(module)!+files.get(suite)!;
      if(previous)expect(result).toBe(previous);
      previous=result;
      expect(result).toContain("graph.successors(node).reduce(");
      expect(result).toContain("self.span_edges.take(a)");
      expect(result).toContain("new Successors(graph)");
      const other=join(out,"client.ts");
      await Bun.write(other,client);
      for(const entry of [idx.target(module),idx.target(suite),other]){
        const {causes,probe,log}=buildProbe(temp,entry,join(out,"tsconfig.json"));
        expect(causes,log).toBe(0);
        for(const command of [[process.execPath,entry],[probe]]){
          const run=Bun.spawnSync(command,{cwd:out});
          expect(run.exitCode,run.stderr.toString()).toBe(0);
        }
      }
      const render=(src:string,file:string)=>{
        const r=resolver(file);
        return reductions(configuredItems(rustTokens(src,"docs"),r.cfg??cfg).tokens,r);
      };
      expect(render(rs.replaceAll("SpantreeEdge","TreeLink").replaceAll("is_reversed","反向"),module)).toContain("反向: !反向");
      expect(render(cases.replaceAll("format_item","格式").replace("[4]: +c4","🔥"),suite)).toContain("🔥");
      for(const [a,b] of [
        ["array_windows::<2>","array_windows::<3>"],[".take()",".clone()"],["supernodes.unify(a, b)","supernodes.find(a, b)"],
        ["DenseBitSet::new_filled","DenseBitSet::new_empty"],[".is_empty(),"," .other(),"],["self.span_edges[this]","self.span_edges[unknown]"]
      ]){
        expect(rs).toContain(a);
        expect(render(rs.replace(a,b),module),b).toBeUndefined();
      }
      for(const [a,b] of [[".node.index()",".op.index()"],[".join(",".other("],["VecGraph::new","VecGraph::unverified"]]){
        expect(cases).toContain(a);
        expect(render(cases.replace(a,b),suite),b).toBeUndefined();
      }
    }
  }finally{rmSync(temp,{recursive:true,force:true});}
},180_000);
