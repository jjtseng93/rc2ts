import {expect,test} from "bun:test";
import {join,resolve} from "node:path";
import {tmpdir} from "node:os";
import {mkdtempSync,rmSync} from "node:fs";
import {hostCfg} from "../src/rust";
import {translationIndex} from "../src/main";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";

const caller=`
import {visit_results,ResultsVisitor} from "./rustc_mir_dataflow/src/framework/visitor";
import {mir,type BasicBlock,type Analysis} from "./rustc_mir_dataflow/src/framework/visitor.imports";
import {Indexed,Iterator,IndexedRows,newtype_index} from "@rc2ts/collections";
class State {
 constructor(public n:number){}
 clone_from(other:State){this.n=other.n;}
}
class Dispatch {
 visit_results_in_block(a:Test,state:State,block:BasicBlock,data:mir.BasicBlockData<number>,vis:ResultsVisitor<number,Test>){
    state.n++;
    vis.visit_block_exit(state,block);
 }
}
class Test implements Analysis<number>{
 declare readonly Domain:State;
 readonly Direction=new Dispatch();
 bottom_value(_:mir.Body<number>){return new State(-1);}
}
class Hooks extends ResultsVisitor<number,Test>{
 seen:number[]=[];
 override visit_block_exit(state:State,block:BasicBlock){this.seen.push(state.n,block);}
}
class Exit {
 constructor(readonly edges:BasicBlock[]){}
 successors(){return new Iterator(this.edges);}
}
const b=(n:number)=>n as BasicBlock;
function block(...edges:BasicBlock[]){return {terminator:new Exit(edges)};}
const blocks=new IndexedRows<BasicBlock,mir.BasicBlockData<number>>([
  block(b(1),b(2),b(2)),block(b(3)),block(b(0),b(3)),block(b(3)),block()
],newtype_index<BasicBlock>(0xffffff00));
const body={basic_blocks:blocks};
const iter=mir.traversal.preorder(body);
if(iter.size_hint()[1]!==5)throw Error("hint");
for(let item=iter.next();item;item=iter.next())console.log(item[0]);
const vis=new Hooks();
const entry_states=Indexed.from_fn_n<BasicBlock,State>(i=>new State(10+i),5);
const results={analysis:new Test(),entry_states};
visit_results(body,[b(2),b(0),b(2)],results,vis);
console.log(vis.seen.join(","),entry_states.at(b(2)).n);
let failed=false;
try{visit_results(body,[b(4)],results,vis)}catch{failed=true}
if(!failed)throw Error("missing assert");
`;

test("dataflow visits selected reachable blocks with fresh state, even across loops and duplicate edges",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"dataflow-"));
  try{
    const compiler=resolve(import.meta.dir,"../compiler"),file=join(compiler,"rustc_mir_dataflow/src/framework/visitor.rs");
    const source=await Bun.file(file).text();
    let previous="";
    for(const arch of ["arm64","x64"]){
      const out=join(dir,arch),index=translationIndex(compiler,out,hostCfg(arch));
      const target=index.target(file),r=index.resolver(file,target,()=>undefined,true);
      const ts=translate(source,target,r);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.60);
      if(previous)expect(ts).toBe(previous);
      previous=ts;
      expect(translate(source.replaceAll("visit_block_exit","visit_finished"),target,r))
        .toContain("visit_finished(_state: A");
      for(const altered of [source.replace("clone_from","replace"),source.replace("bottom_value","unknown"),
        source.replace("block: BasicBlock) {}","block: BasicBlock) { panic!() }")]){
        expect(altered).not.toBe(source);
        expect(()=>translate(altered,target,r)).toThrow();
      }
      await Bun.write(target,ts);
      await index.writePaths(new Map([[file,ts]]));
      const cfg=join(out,"tsconfig.json"),entry=join(out,"caller.ts");
      await Bun.write(entry,caller);
      for(const path of [target,target.replace(/\.ts$/,".imports.ts"),...["traversal.preorder","traversal.api","mod.traversal"]
        .map(name=>join(out,"rustc_middle/src/mir/"+name+".ts"))]){
        const {causes,log}=auditProbe(dir,path,cfg);
        expect(causes,log).toBe(0);
      }
      const {probe,log,causes}=buildProbe(dir,entry,cfg);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,entry],[probe]]){
        const run=Bun.spawnSync(cmd,{cwd:dir});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe("0\n2\n3\n1\n13,2,11,0,13,2 12\n");
      }
    }
  } finally {rmSync(dir,{recursive:true,force:true});}
},150000);
