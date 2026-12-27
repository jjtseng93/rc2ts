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
import {ResultsCursor} from "./rustc_mir_dataflow/src/framework/cursor";
import {Analysis,mir,Effect,at_index,type BasicBlock,type EffectIndex,type Location} from "./rustc_mir_dataflow/src/framework/cursor.imports";
import {Indexed,IndexedRows,Iterator,newtype_index} from "@rc2ts/collections";
class State {
 constructor(public log:string){}
 clone_from(other:State){this.log=other.log;}
}
class Sequence {
 constructor(readonly IS_FORWARD:boolean){}
 get IS_BACKWARD(){return !this.IS_FORWARD;}
 first_index(data:mir.BasicBlockData<number>){return at_index(Effect.Early,this.IS_FORWARD?0:data.statements.length);}
 next_index(idx:EffectIndex){return idx.effect===Effect.Early? at_index(Effect.Primary,idx.statement_index):at_index(Effect.Early,idx.statement_index+(this.IS_FORWARD?1:-1));}
}
class Test extends Analysis<number> {
 declare readonly Domain:State;
 constructor(readonly Direction:Sequence){super();}
 bottom_value(_:mir.Body<number>){return new State("bottom");}
 apply_early_statement_effect(s:State,_:mir.Statement<number>,l:Location){s.log+="e"+l.statement_index;}
 apply_primary_statement_effect(s:State,_:mir.Statement<number>,l:Location){s.log+="p"+l.statement_index;}
 apply_early_terminator_effect(s:State){s.log+="T";}
 apply_primary_terminator_effect(s:State){s.log+="X";}
}
class Exit {
 constructor(readonly edges:BasicBlock[]){}
 successors(){return new Iterator(this.edges);}
}
const b=(n:number)=>n as BasicBlock;
function block(count:number,...edges:BasicBlock[]){
 const statements:mir.Statement<number>[]=[];
 for(let i=0;i<count;i++)statements.push({} as mir.Statement<number>);
 return {terminator:new Exit(edges),statements};
}
const blocks=new IndexedRows<BasicBlock,mir.BasicBlockData<number>>([
  block(2,b(1)),block(1,b(0)),block(0)
],newtype_index<BasicBlock>(0xffffff00));
const body={basic_blocks:blocks,terminator_loc(block:BasicBlock){return {block,statement_index:blocks.at(block).statements.length};}};
const entry_states=Indexed.from_fn_n<BasicBlock,State>(i=>new State("b"+i),3);
const target={block:b(0),statement_index:1};
function demo(forward:boolean){
 const analysis=new Test(new Sequence(forward));
 const results=new Results<number,Test>(); results.analysis=analysis; results.entry_states=entry_states;
 const cursor=forward?results.into_results_cursor(body):ResultsCursor.new_borrowing(body,results);
 if(cursor.body()!==body||cursor.analysis()!==analysis)throw Error("identity");
 cursor.seek_to_block_start(b(0));
 console.log(cursor.get().log);
 cursor.seek_before_primary_effect(target);
 console.log(cursor.get().log);
 cursor.seek_after_primary_effect(target);
 cursor.seek_after_primary_effect(target);
 console.log(cursor.get().log);
 cursor.seek_before_primary_effect(target);
 console.log(cursor.get().log);
 cursor.apply_custom_effect((_,state)=>{state.log="discard";});
 cursor.seek_after_primary_effect(target);
 console.log(cursor.get().log);
 cursor.seek_to_block_end(b(1));
 console.log(cursor.get().log);
 let failed=false;
 try{cursor.seek_to_block_start(b(2));}catch{failed=true;}
 if(!failed)throw Error("reachability");
 failed=false;
 try{cursor.seek_after_primary_effect({block:b(0),statement_index:3});}catch{failed=true;}
 if(!failed)throw Error("bounds");
}
demo(true);
demo(false);
`;

const expected=`b0
b0e0p0e1
b0e0p0e1p1
b0e0p0e1
b0e0p0e1p1
b1e0p0TX
b0TXe1p1e0p0
b0TXe1
b0TXe1p1
b0TXe1
b0TXe1p1
b1
`;

test("borrowed and owned cursors seek, rewind, apply both effects and reject unreachable blocks",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"analysis-cursor-"));
  try{
    const compiler=resolve(import.meta.dir,"../compiler"),file=join(compiler,"rustc_mir_dataflow/src/framework/cursor.rs");
    const source=await Bun.file(file).text();
    let previous="";
    for(const arch of ["arm64","x64"]){
      const out=join(dir,arch),index=translationIndex(compiler,out,hostCfg(arch));
      const target=index.target(file),r=index.resolver(file,target,()=>undefined,true);
      const ts=translate(source,target,r);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.60);
      if(previous)expect(ts).toBe(previous);
      previous=ts;
      expect(translate(source.replaceAll("seek_before_primary_effect","seek_early"),target,r))
        .toContain("seek_early(target: Location)");
      for(const altered of [source.replace("clone_from","replace"),source.replace("bottom_value","unknown"),
        source.replace("ord.reverse()","ord"),source.replace("SimpleCow::Borrowed(results)","SimpleCow::Owned(results)")]){
        expect(altered).not.toBe(source);
        expect(()=>translate(altered,target,r)).toThrow();
      }
      await Bun.write(target,ts);
      const results=join(compiler,"rustc_mir_dataflow/src/framework/results.rs");
      const resultOut=index.target(results),rs=await Bun.file(results).text();
      const resolveResult=index.resolver(results,resultOut,dep=>dep===file?ts:undefined,true);
      const resultTs=translate(rs,resultOut,resolveResult);
      expect(similarity(rs,resultTs)).toBeGreaterThanOrEqual(.60);
      expect(translate(rs.replace("into_results_cursor","consume"),resultOut,resolveResult)).toContain("public consume<");
      expect(()=>translate(rs.replace("new_owning","unknown"),resultOut,resolveResult)).toThrow();
      expect(()=>translate(rs.replace("new_owning","new_borrowing"),resultOut,resolveResult)).toThrow();
      await Bun.write(resultOut,resultTs);
      await index.writePaths(new Map([[file,ts],[results,resultTs]]));
      const cfg=join(out,"tsconfig.json"),entry=join(out,"caller.ts");
      await Bun.write(entry,caller);
      for(const path of [resultOut,resultOut.replace(/\.ts$/,".imports.ts"),target,...["imports","graph","analysis"].map(name=>target.replace(/\.ts$/,"."+name+".ts")),
          join(out,"rustc_mir_dataflow/src/framework/mod.Effect.ts")]){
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
