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
import {Results} from "./rustc_mir_dataflow/src/framework/results";
import {Analysis as BaseAnalysis} from "./rustc_mir_dataflow/src/framework/cursor.analysis";
import {Forward,Backward,type Direction} from "./rustc_mir_dataflow/src/framework/direction";
import {type Analysis,type BasicBlock,type Location,type SwitchTargetIndex,type TerminatorEdges,type mir} from "./rustc_mir_dataflow/src/framework/direction.imports";
import {visit_results,ResultsVisitor} from "./rustc_mir_dataflow/src/framework/visitor";
import type {mir as graph} from "./rustc_mir_dataflow/src/framework/visitor.imports";
import {Indexed,IndexedRows,Iterator,newtype_index} from "@rc2ts/collections";
import type {CallReturnPlaces,Operand} from "types/rustc_middle/mir";
class State {
 constructor(public log:string){}
 clone_from(other:State){this.log=other.log;}
 clone(){return new State(this.log) as this;}
}
class Test extends BaseAnalysis<number> implements Analysis<number> {
 declare readonly Domain:State;
 declare readonly SwitchIntData:number;
 constructor(readonly Direction:Direction,public enabled=false){super();}
 bottom_value(){return new State("bottom");}
 apply_early_statement_effect(s:State,_:graph.Statement<number>,l:Location){s.log+="e"+l.statement_index;}
 apply_primary_statement_effect(s:State,_:graph.Statement<number>,l:Location){s.log+="p"+l.statement_index;}
 apply_early_terminator_effect(s:State){s.log+="T";}
 apply_primary_terminator_effect(s:State){s.log+="X";}
 get_terminator_edges(state:State,term:mir.Terminator<number>){
   if(!state.log.endsWith("T"))throw Error("primary effect called before edges");
   return term.edges();
 }
 get_switch_int_data(){return this.enabled?0:null;}
 apply_call_return_effect(s:State,block:BasicBlock){s.log+="R"+block;}
 apply_switch_int_edge_effect(s:State,data:number,idx:SwitchTargetIndex){s.log+=idx==="Otherwise"?"Z":"N"+idx.Normal;}
}
class Hooks extends ResultsVisitor<number,Test>{
 override visit_block_exit(state:State,block:BasicBlock){console.log(block,state.log);}
}
const b=(n:number)=>n as BasicBlock;
class Exit {
 constructor(readonly output:TerminatorEdges<unknown,number>,readonly next:BasicBlock[]){}
 successors(){return new Iterator(this.next);}
 edges(){return this.output;}
}
function block(output:TerminatorEdges<unknown,number>,...next:BasicBlock[]){
 const statements=[{} as graph.Statement<number>,{} as graph.Statement<number>];
 return {terminator:new Exit(output,next),statements};
}
class Choices {
 iter(){return [[11n,b(0)],[32n,b(1)]] as const;}
 otherwise(){return b(3);}
 all_targets(){return [b(0),b(1),b(3)];}
}
const place={} as CallReturnPlaces<unknown,number>,discr={} as Operand<number>;
const rows=[
 block({kind:"Double",target:b(1),unwind:b(2)},b(1),b(2)),
 block({kind:"AssignOnReturn",return_:[b(2)],cleanup:b(0),place},b(2),b(0)),
 block({kind:"SwitchInt",targets:new Choices(),discr},b(0),b(1),b(3)),
 block({kind:"Single",target:b(4)},b(4)),
 block({kind:"None"})
];
class Predecessors {
 private lists:BasicBlock[][]=[];
 constructor(n:number){for(let i=0;i<n;i++)this.lists.push([]);}
 at(block:BasicBlock){const rows=this.lists,i=block>>>0;if(i!==block||i>=rows.length)throw RangeError();return rows[i];}
}
const preds=new Predecessors(rows.length);
for(let i=0;i<rows.length;i++)for(const to of rows[i].terminator.next)preds.at(to).push(b(i));
class Blocks extends IndexedRows<BasicBlock,mir.BasicBlockData<number>>{
 constructor(){super(rows,newtype_index<BasicBlock>(0xffffff00));}
 predecessors(){return preds;}
}
const body={basic_blocks:new Blocks(),terminator_loc(block:BasicBlock){return {block,statement_index:this.basic_blocks.at(block).statements.length};}};
const entry_states=Indexed.from_fn_n<BasicBlock,State>(i=>new State("b"+i),rows.length);
function emit(block:BasicBlock,state:State){console.log(block,state.log);}
function run(direction:Direction){
 const analysis=new Test(direction);
 const results=new Results<number,Test>();
 results.analysis=analysis;results.entry_states=entry_states;
 visit_results(body,[b(0),b(2)],results,new Hooks());
 const cursor=results.into_results_cursor(body);
 cursor.seek_after_primary_effect({block:b(0),statement_index:1});
 console.log(cursor.get().log);
 let idx=direction.first_index(rows[0]);
 idx=direction.next_index(direction.next_index(idx));
 console.log(direction.IS_FORWARD,direction.IS_BACKWARD,idx.statement_index,idx.effect);
 for(let i=0;i<rows.length;i++)
   direction.apply_effects_in_block(analysis,body,new State("s"+i),b(i),rows[i],emit);
 analysis.enabled=true;
 if(direction.IS_FORWARD)direction.apply_effects_in_block(analysis,body,new State("switch"),b(2),rows[2],emit);
 else{
   let failed=false;
   try{direction.apply_effects_in_block(analysis,body,new State("switch"),b(1),rows[1],emit);}
   catch{failed=true;}
   if(!failed)throw Error("backward switch must fail");
 }
}
run(Forward);
run(Backward);
`;

const expected=`0 b0e0p0e1p1TX
2 b2e0p0e1p1TX
b0e0p0e1p1
true false 1 0
1 s0e0p0e1p1TX
2 s0e0p0e1p1TX
0 s1e0p0e1p1TX
2 s1e0p0e1p1TXR1
0 s2e0p0e1p1TX
1 s2e0p0e1p1TX
3 s2e0p0e1p1TX
4 s3e0p0e1p1TX
0 switche0p0e1p1TXN0
1 switche0p0e1p1TXN1
3 switche0p0e1p1TXZ
0 b0TXe1p1e0p0
2 b2TXe1p1e0p0
b0TXe1p1
false true 1 0
1 s0TXe1p1e0p0
2 s0TXe1p1e0p0
0 s1TXe1p1e0p0
2 s1TXe1p1e0p0
0 s2TXe1p1e0p0
1 s2TXe1p1e0p0R1
2 s3TXe1p1e0p0
3 s4TXe1p1e0p0
0 switchTXe1p1e0p0
`;

test("dataflow trait dispatches both directions, traverses every edge form, and interoperates with the cursor and visitor",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"analysis-direction-"));
  try{
    const compiler=resolve(import.meta.dir,"../compiler"),folder=join(compiler,"rustc_mir_dataflow/src/framework");
    const unit=join(folder,"direction.rs"),source=await Bun.file(unit).text();
    let previous="";
    for(const arch of ["arm64","x64"]){
      const out=join(dir,arch),index=translationIndex(compiler,out,hostCfg(arch));
      const tree=new Map<string,string>();
      const translateUnit=async(name:string)=>{
        const file=join(folder,name+".rs"),target=index.target(file);
        const r=index.resolver(file,target,dep=>tree.get(dep),true);
        const rs=await Bun.file(file).text();
        const ts=translate(rs,target,r);
        expect(similarity(rs,ts)).toBeGreaterThanOrEqual(.60);
        tree.set(file,ts);
        await Bun.write(target,ts);
      };
      for(const name of arch==="arm64"?["visitor","direction","cursor","results"]:["cursor","results","visitor","direction"]){
        await translateUnit(name);
      }
      const ts=tree.get(unit)!;
      if(previous)expect(ts).toBe(previous);
      previous=ts;
      const target=index.target(unit),r=index.resolver(unit,target,dep=>tree.get(dep),true);
      expect(translate(source.replaceAll("Backward","Reverse"),target,r)).toContain("export const Reverse = new Direction(");
      expect(translate(source.replace("enumerate().rev()","enumerate()"),target,r))
        .toContain("let statement_index = 0; statement_index < statements.length");
      for(const altered of [source.replace("clone_from","replace"),source.replace("apply_call_return_effect","unknown"),
        source.replace("predecessors","successors"),source.replace("IS_FORWARD: bool = false","IS_FORWARD: bool = true")]){
        expect(altered).not.toBe(source);
        expect(()=>translate(altered,target,r)).toThrow();
      }
      await index.writePaths(tree);
      const cfg=join(out,"tsconfig.json"),entry=join(out,"caller.ts");
      await Bun.write(entry,caller);
      for(const path of [target,target.replace(/\.ts$/,".imports.ts"),
          join(out,"rustc_mir_dataflow/src/framework/mod.SwitchTargetIndex.ts")]){
        const {causes,log}=auditProbe(dir,path,cfg);
        expect(causes,log).toBe(0);
      }
      const {probe,log,causes}=buildProbe(dir,entry,cfg);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,entry],[probe]]){
        const run=Bun.spawnSync(cmd,{cwd:dir});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe(expected);
      }
    }
  } finally {rmSync(dir,{recursive:true,force:true});}
},150000);
