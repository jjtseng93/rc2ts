import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";

const entry=`import {ref} from "./rustc_data_structures/src/graph/reference";
import {Iterator} from "@rc2ts/collections";
type Node=0|1|2;
class Network {
    declare readonly Node:Node;
    num_nodes(){return 3;}
    start_node():Node{return 1;}
    outgoing=new Iterator<Node>([1,2,0]);
    successors(node:Node){
        if(node!==1)throw Error("wrong argument");
        return this.outgoing;
    }
    predecessors(node:Node){return new Iterator<Node>(node===1?[2]:[]);}
}
const graph=new Network();
const count=ref.implGraph<"g",Network>(),root=ref.implStart<"g",Network>();
const out=ref.implSucc<"g",Network>(),incoming=ref.implPred<"g",Network>();
const start:Node=root.start_node(graph);
const consumed=graph.outgoing.next();
const remaining=out.successors(graph,start);
console.log(count.num_nodes(graph),start,consumed,remaining===graph.outgoing);
console.log([...remaining].join(","),[...incoming.predecessors(graph,start)].join(","));
console.log(graph.outgoing.next());
`;

test("borrowed graph implementations retain the shared node type and exact input iterator",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-graph-ref-"));
  try{
    const root=join(import.meta.dir,"../compiler"),file=join(root,"rustc_data_structures/src/graph/reference.rs");
    const source=await Bun.file(file).text();
    for(const arch of ["arm64","x64"]){
      const out=join(dir,arch),index=moduleIndex(root,out,hostCfg(arch,"linux"),new Map(),"../rust/library");
      const dest=index.target(file),run=(s:string)=>translate(s,dest,index.resolver(file,dest,()=>undefined,true));
      const ts=run(source);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      expect(ts).toContain('type Node = G["Node"]');
      await Bun.write(dest,ts);await index.writePaths(new Map([[file,ts]]));
      const cfg=join(out,"tsconfig.json"),main=join(out,"entry.ts");
      await Bun.write(main,entry);
      expect(auditProbe(dir,dest,cfg).causes).toBe(0);
      const {probe,causes,log}=buildProbe(dir,main,cfg);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,main],[probe]]){
        const result=Bun.spawnSync(cmd,{cwd:out});
        expect(result.exitCode,result.stderr.toString()).toBe(0);
        expect(result.stdout.toString()).toBe("3 1 1 true\n2,0 2\nnull\n");
      }
      const changed=run(source.replaceAll(/\bG\b/g,"Network").replaceAll("'graph","'view").replaceAll(/\bnode\b/g,"vertex"));
      expect(changed).toContain("implSucc<$view, Network extends");
      expect(changed).toContain("self.successors(vertex)");
      for(const [old,next] of [
        ["type Node = G::Node","type Node = usize"],
        ["(**self).successors(node)","(**self).predecessors(node)"],
        ["(**self).num_nodes()","(**self).num_nodes()+1"],
        ["fn start_node(&self)","fn start_node(&mut self)"],
        ["for &'graph G","for &'static G"],
        ["G: Predecessors","G: StartNode"],
        ["use super::*;","use super::*;use crate::missing;"],
      ])expect(()=>run(source.replace(old,next)),old).toThrow();
      expect(()=>run(source+source.slice(source.lastIndexOf("impl<'graph")))).toThrow();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);
