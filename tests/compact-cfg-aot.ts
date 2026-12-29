import {RemoveUnneededDrops} from "../output/rustc_mir_transform/src/remove_unneeded_drops";
import {simplify_cfg} from "../output/rustc_mir_transform/src/simplify.cfg";
import type {Body,TyCtxt} from "../output/rustc_mir_transform/src/simplify.cfg_inputs";
import {BasicBlock} from "../output/rustc_mir_transform/src/simplify.imports";
import {type SourceInfo} from "../output/rustc_middle/src/mir";
import {Statement} from "../output/rustc_middle/src/mir/statement.api";
import {Arc} from "../src/collections";
import {Exit,indexed,session,Block,model} from "./unwind-aot";

export function block(tag:string,target=0,cases:number[]=[],drop=false){
  const edges=new Uint32Array(cases);
  const term=new Exit(tag,undefined,undefined,0,BasicBlock.new(target),BasicBlock.ZERO,drop,edges);
  return Block.fromExit(term,false);
}
export function add(b:Block,nop=false){
  b.statements.push(Statement.new({} as SourceInfo,nop?{tag:"Nop"}:{tag:"ConstEvalCounter"}));
}
export function run(table:Block[],phase="Runtime",preserve=false,direct=false){
  const {blocks,cache,shrinks}=indexed(table);
  const body=model(blocks,phase) as unknown as Body<unknown>;
  const tcx={sess:session(undefined,undefined,false,preserve)} as unknown as TyCtxt<unknown>;
  const before=cache.cfg_cache();
  if(direct)simplify_cfg(tcx,body);
  else new RemoveUnneededDrops().run_pass(tcx,body);
  const after=cache.cfg_cache();
  const invalidated=!Arc.ptr_eq(before,after);
  before.release();after.release();
  return {invalidated,shrinks:shrinks()};
}
export function term(b:Block){return b.terminator as unknown as Exit;}
if(import.meta.main){
  for(const phase of ["Built","Analysis","Runtime"]){
    const table=[block("Drop",1),block("Goto",2),block("SwitchInt",0,[3,3]),block("Return"),block("Unreachable")];
    add(table[1],true);add(table[3]);
    const result=run(table,phase);
    console.log(phase,table.length,term(table[0]).kind.tag,table[0].statements.len(),result.shrinks,result.invalidated);
  }
  const cyc=[block("Drop",1),block("Goto",2),block("Goto",1)];
  run(cyc);
  console.log(cyc.length,term(cyc[0]).current.target);
}
