import {MultipleReturnTerminators} from "../output/rustc_mir_transform/src/multiple_return_terminators";
import type {TyCtxt} from "../output/rustc_mir_transform/src/@pass_manager";
import {BasicBlock,type Body} from "../output/rustc_mir_transform/src/simplify.imports";
import {PassCtx,specialize} from "../output/rustc_mir_transform/src";
import {Statement} from "../output/rustc_middle/src/mir/statement.api";
import {BasicBlockData,type SourceInfo} from "../output/rustc_middle/src/mir";
import {Exit,indexed,session} from "./unwind-aot";
import {Arc} from "../src/collections";
const tcx={sess:session()} as unknown as TyCtxt<unknown>;
const pass=new MultipleReturnTerminators();
const enabled=specialize(MultipleReturnTerminators);
if(enabled(pass,new PassCtx(tcx.sess,3))||!enabled(pass,new PassCtx(tcx.sess,4)))throw Error("policy");
function exit(tag:"Return"|"Unreachable"|"FalseEdge"|"Goto",target=BasicBlock.ZERO,imaginary=BasicBlock.ZERO){
 const result=new Exit(tag,undefined,undefined,0,target,imaginary);
 result.source_info.span=123n;
 result.source_info.scope=9;
 return result;
}
function go(target:number){return exit("Goto",BasicBlock.new(target));}
function fork(a:number,b:number){return exit("FalseEdge",BasicBlock.new(a),BasicBlock.new(b));}
function run(exits:Exit[],cleanup=false,nonempty=false){
 const table:BasicBlockData<unknown>[]=[];
 for(let i=0;i<exits.length;i++)table.push(BasicBlockData.new(exits[i] as unknown as BasicBlockData<unknown>["terminator"],cleanup&&i===exits.length-1));
 if(nonempty)table[1].statements.push(Statement.new({} as SourceInfo,{tag:"Nop"}));
 const {cache,blocks}=indexed(table);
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
function graph(){return [fork(2,3),exit("Return"),go(1),fork(4,5),exit("Unreachable"),exit("Unreachable")];}
run(graph());
run(graph(),true);
run([go(0)]);
run([go(1),exit("Return")],false,true);
