import {MultipleReturnTerminators} from "../output/rustc_mir_transform/src/multiple_return_terminators";
import type {TyCtxt} from "../output/rustc_mir_transform/src/@pass_manager";
import {BasicBlock,type Body} from "../output/rustc_mir_transform/src/simplify.imports";
import {PassCtx,specialize} from "../output/rustc_mir_transform/src";
import {Statement} from "../output/rustc_middle/src/mir/statement.api";
import {BasicBlockData,type SourceInfo} from "../output/rustc_middle/src/mir";
import {BasicBlocks} from "../output/rustc_middle/src/mir/basic_blocks.api";
import {IndexedRows,Iterator,ThinVec,Arc} from "../src/collections";
import {Vec} from "../src/flow";
const tcx={sess:{opts:{unstable_opts:{mir_enable_passes:new Vec<[string,boolean]>([])}}}} as unknown as TyCtxt<unknown>;
const pass=new MultipleReturnTerminators();
const enabled=specialize(MultipleReturnTerminators);
if(enabled(pass,new PassCtx(tcx.sess,3))||!enabled(pass,new PassCtx(tcx.sess,4)))throw Error("policy");
// Fixture input for the four tested terminators. Keep the edge reader and
// the in-place target remapper on the same object as required by MIR.
class Exit {
 source_info={span:123n,scope:9};
 current;
 constructor(tag:"Return"|"Unreachable"|"FalseEdge"|"Goto",target=BasicBlock.ZERO,imaginary_target=BasicBlock.ZERO){
   this.current={tag,target,imaginary_target,real_target:target,loop_hint_attrs:ThinVec.new()};
 }
 get kind(){return this.current;}
 set kind(k:{tag:string}){
   if(k.tag!=="Return")throw Error("unexpected replacement");
   this.current.tag=k.tag;
 }
 successors(){
   const k=this.current;
   if(k.tag==="FalseEdge")return new Iterator([k.real_target,k.imaginary_target]);
   if(k.tag==="Goto")return new Iterator([k.target]);
   if(k.tag==="Return"||k.tag==="Unreachable")return new Iterator<BasicBlock>([]);
   throw Error("unsupported fixture");
 }
 successors_mut(f:(b:BasicBlock)=>BasicBlock){
   const k=this.current;
   if(k.tag==="FalseEdge"){k.real_target=f(k.real_target);k.imaginary_target=f(k.imaginary_target);}
   else if(k.tag==="Goto")k.target=f(k.target);
   else if(k.tag!=="Return"&&k.tag!=="Unreachable")throw Error("unsupported fixture");
 }
}
function go(target:number){return new Exit("Goto",BasicBlock.new(target));}
function fork(a:number,b:number){return new Exit("FalseEdge",BasicBlock.new(a),BasicBlock.new(b));}
function run(exits:Exit[],cleanup=false,nonempty=false){
 const table:BasicBlockData<unknown>[]=[];
 for(let i=0;i<exits.length;i++)table.push(BasicBlockData.new(exits[i] as unknown as BasicBlockData<unknown>["terminator"],cleanup&&i===exits.length-1));
 if(nonempty)table[1].statements.push(Statement.new({} as SourceInfo,{tag:"Nop"}));
 const cache=BasicBlocks.new(table),rows=new IndexedRows(table,BasicBlock);
 const blocks={as_mut(){return cache.as_mut();},at(b:BasicBlock){return rows.at(b);},len(){return rows.len();},iter_enumerated(){return rows.iter_enumerated();}};
 const before=cache.cfg_cache();
 pass.run_pass(tcx,{basic_blocks:blocks} as unknown as Body<unknown>);
 const after=cache.cfg_cache();
 if(Arc.ptr_eq(before,after))throw Error("stale cache");
 before.release();after.release();
 for(const row of table){
   const term=row.terminator as unknown as Exit;
   let text=term.kind.tag;
   const edges=term.successors();
   let line=String(text);
   for(let e=edges.next();e!==null;e=edges.next())line+=" "+String(e);
   console.log(line,term.source_info.scope,String(term.source_info.span));
 }
}
function graph(){return [fork(2,3),new Exit("Return"),go(1),fork(4,5),new Exit("Unreachable"),new Exit("Unreachable")];}
run(graph());
run(graph(),true);
run([go(0)]);
run([go(1),new Exit("Return")],false,true);
