import {CtfeLimit} from "../output/rustc_mir_transform/src/ctfe_limit";
import {PassCtx,specialize} from "../output/rustc_mir_transform/src";
import type {Body,TyCtxt} from "../output/rustc_mir_transform/src/@ctfe_limit";
import {BasicBlockData,type SourceInfo} from "../output/rustc_middle/src/mir";
import type {Terminator} from "../output/rustc_middle/src/mir/terminator.types";
import {Statement} from "../output/rustc_middle/src/mir/statement.api";
import {BasicBlocks} from "../output/rustc_middle/src/mir/basic_blocks.api";
import {TestGraph} from "../output/rustc_data_structures/src/graph/tests";
import {dominators} from "../output/rustc_data_structures/src/graph/dominators/mod";
import {IndexedRows,U32,Arc} from "../src/collections";
import {Vec,onSpanTransition} from "../src/flow";

const tcx={sess:{opts:{unstable_opts:{mir_enable_passes:new Vec<[string,boolean]>([])}}}} as unknown as TyCtxt<unknown>;
const pass=new CtfeLimit();
if(!specialize(CtfeLimit)(pass,new PassCtx(tcx.sess,0)))throw Error("policy");
let events="";
const detach=onSpanTransition((name,phase)=>{events+=name+"."+phase+" ";});
function run(edges:[number,number][],calls:number[],tails:number[]){
  const graph=TestGraph.new(0,edges);
  const d=dominators(graph);
  let visits="";
  const table:BasicBlockData<unknown>[]=[],infos:SourceInfo[]=[];
  for(let i=0;i<graph.num_nodes();i++){
    const tag=calls.includes(i)?"Call":tails.includes(i)?"TailCall":"Goto";
    const info={block:i} as unknown as SourceInfo;
    const term={kind:{tag},source_info:info,successors(){
      visits+=String(i);
      return graph.successors(i);
    }};
    const data=BasicBlockData.new(term as unknown as Terminator<unknown>,false);
    data.statements.push(Statement.new(info,{tag:"Nop"}));
    infos.push(info);table.push(data);
  }
  // Supply only the borrowed input operations. The analysis, pass,
  // statement constructor, iterator and storage are the real providers.
  const rows=new IndexedRows(table,U32),blocks=BasicBlocks.new(table);
  const input={
    as_mut_preserves_cfg(){return blocks.as_mut_preserves_cfg();},
    dominators(){return d;},
    iter_enumerated(){return rows.iter_enumerated();}
  };
  const cache=blocks.cfg_cache();
  pass.run_pass(tcx,{basic_blocks:input} as unknown as Body<unknown>);
  const next=blocks.cfg_cache();
  if(!Arc.ptr_eq(cache,next))throw Error("counter insertion invalidated the CFG cache");
  cache.release();next.release();
  let counters="";
  for(let i=0;i<table.length;i++){
    const stmts=table[i].statements.as_slice();
    if(stmts[0].kind.tag!=="Nop"||stmts.length>2)throw Error("statement order");
    if(stmts.length===2){
      if(stmts[1].kind.tag!=="ConstEvalCounter"||stmts[1].source_info!==infos[i])throw Error("counter");
      counters+=String(i);
    }
  }
  console.log(counters+" / "+visits);
}
run([[0,1],[1,2],[2,1],[1,3],[3,4],[4,4],[5,5],[6,6]],[3,6],[4]);
run([[0,1],[0,2],[1,3],[2,3],[3,2],[3,1],[4,4]],[],[]);
run([[0,0],[0,1],[1,2],[2,2],[2,1]],[],[]);
run([[0,1],[1,2],[2,3]],[0,1],[2,3]);
detach();
console.log(events.trim());
