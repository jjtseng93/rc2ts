import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {DenseBitSet,IndexVec,Slot,ArrayVec,captureDebug,debug} from "../src/linked";
import {linkedModule} from "../src/linked-module";
import {linkedTests} from "../src/linked-tests";
import {moduleIndex} from "../src/modules";
import {configuredItems,hostCfg,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {sourceOptions} from "../src/source-options";
import {translate} from "../src/translate";
import {buildProbe} from "./native-audit";

test("mutable option slots, sparse index allocation and incremental iteration",()=>{
  const v=IndexVec.new<{index():number},Slot<string>>();
  const slot=v.ensure_contains_elem({index:()=>2},()=>Slot.none());
  expect(slot.replace("❤️").is_none()).toBe(true);
  const alias=slot.as_mut().unwrap();
  alias.value="🐱";
  expect(slot.as_ref().unwrap()).toBe("🐱");
  expect(v.at({index:()=>1}).is_none()).toBe(true);
  expect(()=>v.at({index:()=>3})).toThrow();
  const values=ArrayVec.new<string>();
  values.push("A");values.push("B");values.push("C");
  const seen:string[]=[];
  const mapped=values.iter().enumerate().map((i,v)=>{seen.push(v);return i;});
  expect(seen).toEqual([]);
  expect(mapped.all(i=>i<1)).toBe(false);
  expect(seen).toEqual(["A","B"]);
  expect(mapped.next()).toBe(2);
  expect(mapped.next()).toBeNull();
  const lazy=values.iter().enumerate().map((i,v)=>v).map(v=>{seen.push(v);return v;});
  expect(lazy.next()).toBe("A");
  expect(seen).toEqual(["A","B","C","A"]);
  const bits=DenseBitSet.new_empty(67);
  for(const v of [0,1,31,31,32,63,64,66])bits.insert(v);
  expect(bits.count()).toBe(7);
  const events:{pattern:string;args:unknown[]}[]=[];
  let n=0;
  debug("{:?}")?.(++n);
  expect(n).toBe(0);
  captureDebug(events);
  try{debug("{:?}")?.(++n);}finally{captureDebug();}
  expect(events).toEqual([{pattern:"{:?}",args:[1]}]);
});

const traversal=`
import {LinkedGraph,NodeIndex,OUTGOING} from "./mod";
const g=LinkedGraph.with_capacity<string,string>(5,4);
const a=g.add_node("🍏"),b=g.add_node("🍎"),c=g.add_node("🦀");
g.add_edge(a,b,"ab");
g.add_edge(a,c,"ac");
g.add_edge(c,a,"ca");
g.mut_node_data(b).value="B";
if(g.node_data(b)!=="B")throw Error("borrow");
const order=g.depth_traverse(a,OUTGOING);
if(order.len()!==2||order.next()!.node_id()!==0||order.next()!.node_id()!==1||order.next()!.node_id()!==2||order.next()!==null)
  throw Error("stack order");
`;
const coverage=`
import {LinkedGraph,NodeIndex,OUTGOING,INCOMING,INVALID_EDGE_INDEX} from "./mod";
const g=LinkedGraph.new<string,string>();
const a=g.add_node("🍏"),b=g.add_node("🍎"),c=g.add_node("🦀");
const missing=new NodeIndex(3),last=new NodeIndex(4);
g.add_node_with_idx(last,"🏁");
const ab=g.add_edge(a,b,"ab"),ac=g.add_edge(a,c,"ac");
g.add_edge(c,a,"ca");
if(g.edge(ab).source().node_id()!==0||g.edge(ac).target().node_id()!==2)throw Error("endpoints");
if(!g.node(missing).data.is_none()||g.len_nodes()!==5)throw Error("sparse");
let n=0;
if(g.each_node((i,x)=>++n<2)||n!==2)throw Error("short circuit");
if(g.successor_nodes(a).next()!.node_id()!==2||g.predecessor_nodes(a).next()!.node_id()!==2)throw Error("map");
if(g.adjacent_edges(a,INCOMING).size_hint()[1]!==3)throw Error("hint");
const post=g.nodes_in_postorder(OUTGOING,a);
const ids:number[]=[];
for(const n of post.iter())ids.push(n.node_id());
if(post.len()!==5||ids.join()!=="2,1,0,3,4")throw Error("postorder");
let caught=false;
try{g.edge(INVALID_EDGE_INDEX);}catch{caught=true;}
if(!caught)throw Error("invalid sentinel");
`;

test("translate linked storage, iterators and all of their original test callbacks",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-linked-"));
  try{
    // A local macro fixture keeps this test independent of Cargo's cache.
    // Only the checked module_path!() DEBUG expansion is supported.
    const dep=join(dir,"tracing-0.1.0");
    await Bun.write(join(dep,"Cargo.toml"),'[package]\nname="tracing"\nversion="0.1.0"\nedition="2021"\n');
    await Bun.write(join(dep,"src/lib.rs"),"mod macros;");
    await Bun.write(join(dep,"src/macros.rs"),`
#[macro_export] macro_rules! debug {
  ($($t:tt)*) => { $crate::event!(target: module_path!(), $crate::Level::DEBUG, $($t)*) };
}`);
    const root=join(import.meta.dir,"../compiler"),{targets}=sourceOptions(["--compiler-targets"]);
    const path=join(root,"rustc_data_structures/src/graph/linked_graph"),file=join(path,"mod.rs"),tests=join(path,"tests.rs");
    const input=readFileSync(file,"utf8"),suite=readFileSync(tests,"utf8");
    let previous:string|undefined;
    for(const arch of ["arm64","x64"]){
      const out=join(dir,arch),cfg=hostCfg(arch);
      const index=moduleIndex(root,out,cfg,undefined,"../rust/library",[dep],undefined,undefined,undefined,targets);
      const seen=new Map<string,string>();
      const resolver=(f:string)=>index.resolver(f,index.target(f),dep=>seen.get(dep),true);
      for(const f of [file,tests]){
        const source=readFileSync(f,"utf8"),target=index.target(f);
        const ts=translate(source,target,resolver(f));
        expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
        await Bun.write(target,ts);seen.set(f,ts);
      }
      await index.writePaths(seen);
      const mod=seen.get(file)!,cases=seen.get(tests)!;
      if(previous)expect(mod+cases).toBe(previous);
      previous=mod+cases;
      expect(mod).toContain("this.enumerated_nodes().all(");
      expect(mod).toContain("this.self.visited.count()");
      expect(cases).toContain("edge.source()");
      expect(cases).toContain("each_adjacent_from_d();");
      const entry=join(index.target(file),"../traverse.ts"),mixed=join(index.target(file),"../mixed.ts");
      await Bun.write(entry,traversal);await Bun.write(mixed,coverage);
      for(const path of [index.target(file),index.target(tests),entry,mixed]){
        const config=join(out,"tsconfig.json");
        const js=Bun.spawnSync([process.execPath,"--tsconfig-override="+config,path],{cwd:out});
        expect(js.exitCode,js.stderr.toString()).toBe(0);
        const {probe,causes}=buildProbe(out,path,config);
        expect(causes,path).toBe(0);
        const native=Bun.spawnSync([probe],{cwd:out});
        expect(native.exitCode,native.stderr.toString()).toBe(0);
        expect(native.stdout.toString()).toBe(js.stdout.toString());
      }
      const render=(text:string)=>linkedModule(configuredItems(rustTokens(text,"docs"),cfg).tokens,resolver(file));
      const renderTests=(text:string)=>linkedTests(configuredItems(rustTokens(text,"docs"),cfg).tokens,resolver(tests));
      const renamed=render(input.replaceAll("NodeIndex","節點").replaceAll("add_node","新增").replace("A concrete","🌐 A concrete"));
      expect(renamed).toContain("class 節點");
      expect(renamed).toContain("新增(");
      expect(renamed).toContain("🌐 A concrete");
      for(const [a,b] of [["use tracing::debug;","use unknown::debug;"],["visited.count()","visited.unknown()"],[".replace(data)",".replace(unknown)"],["[EdgeIndex; 2]","[EdgeIndex; 3]"]]){
        expect(input).toContain(a);expect(render(input.replace(a,b)),b).toBeUndefined();
      }
      for(const [a,b] of [["graph.each_node(","graph.missing("],["edge.source()","edge.unknown()"],["NodeIndex(2)",'NodeIndex("xx")']]){
        expect(suite).toContain(a);expect(renderTests(suite.replace(a,b)),b).toBeUndefined();
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},180_000);
