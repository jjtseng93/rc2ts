import {EraseDerefTemps} from "../output/rustc_mir_transform/src/erase_deref_temps";
import {type PassCtx,PassPolicy} from "../output/rustc_mir_transform/src";
import {type TyCtxt} from "../output/rustc_mir_transform/src/@pass_manager";
import {BasicBlocks} from "../output/rustc_middle/src/mir/basic_blocks.api";
import {type BasicBlockData as Block} from "../output/rustc_middle/src/mir";
import {BasicBlockData,Body,Local,LocalInfo,Place,Rvalue,SourceInfo,WithRetag} from "../output/rustc_middle/src/mir/mod.mut";
import {Arc,OwnedVec} from "../src/collections";

import {span,ty} from "./mir-handles";
const source_info=SourceInfo.outermost(span);
const one=1 as Local;
const place:Place<unknown>={local:one,projection:[{kind:"Index",Index:one}]};
class LocalRecord {
  constructor(public value:LocalInfo<unknown>){}
  as_mut(){return this;}
  unwrap_crate_local(){return this;}
}
class Decl {
  source_info=source_info;
  user_ty=null;
  ty=ty;
  constructor(readonly local_info:LocalRecord){}
  is_deref_temp(){return this.local_info.value.tag==="DerefTemp";}
}
function copy():Rvalue<unknown>{return {kind:"CopyForDeref",CopyForDeref:place};}
function block(value:Rvalue<unknown>):BasicBlockData<unknown>{
  return {
    statements:[{source_info,kind:{kind:"Assign",Assign:{lhs:place,rvalue:value}},debuginfos:[]}],
    after_last_stmt_debuginfos:[],terminator:{source_info,kind:{tag:"Return"}}
  };
}
const first=copy(),last=copy();
const original:Rvalue<unknown>={kind:"Use",Use:[{tag:"Move",payload:place},WithRetag.Yes]};
const normal=new LocalRecord({tag:"AggregateTemp"}),temp=new LocalRecord({tag:"DerefTemp"});
const blocks=[block(first),block(original),block(last)];
// Both projections share BasicBlocks' allocation. The mutable walker
// observes the statement views and never writes the graph header.
const basic_blocks=BasicBlocks.new(blocks as unknown as Block<unknown>[]);
const local_decls=[new Decl(normal),new Decl(temp)];
const body={basic_blocks,span,source_scopes:[],local_decls,coroutine:null,
  user_type_annotations:Array.from({length:1},()=>({span,inferred_ty:ty})),required_consts:null,var_debug_info:OwnedVec.new()} as unknown as Body<unknown>;
const pass=new EraseDerefTemps<unknown>();
if(pass.policy({} as PassCtx<unknown>)!==PassPolicy.Required)throw Error("disabled cleanup");
const before=basic_blocks.cfg_cache();
function check(v:Rvalue<unknown>){
  if(v.kind!=="Use"||v.CopyForDeref!==undefined||v.Use[1]!==WithRetag.No)throw Error("stale variant");
  const operand=v.Use[0];
  if(operand.tag!=="Copy"||operand.payload!==place)throw Error("incorrect operand");
}
for(let i=0;i<2;i++){
  pass.run_pass({} as TyCtxt<unknown>,body);
  check(first);check(last);
  if(original.Use[0].tag!=="Move"||original.Use[1]!==WithRetag.Yes)throw Error("changed normal copy");
  if(temp.value.tag!=="Boring"||normal.value.tag!=="AggregateTemp")throw Error("incorrect locals");
  const after=basic_blocks.cfg_cache();
  if(!Arc.ptr_eq(before,after))throw Error("invalidated CFG");
  after.release();
}
before.release();
console.log("3 blocks, 2 copies, 1 temporary, CFG preserved");
