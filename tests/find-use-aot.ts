import {IndexFilter,Iterator} from "../src/collections";
import {find} from "../output/rustc_borrowck/src/diagnostics/find_use";
import type {Body,Location,RegionVid,TyCtxt,RegionInferenceContext,mir} from "../output/rustc_borrowck/src/diagnostics/find_use.imports";
import {BasicBlock} from "../output/rustc_middle/src/mir/mod.Locations";
import {SourceInfo,type Span,type Region,type Ty,type Statement,type TerminatorKind,type Local} from "../output/rustc_middle/src/mir/mod.walk";
import type {UnwindAction} from "types/rustc_middle/mir/syntax";

const target=7 as RegionVid,other=8 as RegionVid;
const ty={} as Ty<unknown>,ignored={} as Ty<unknown>,source_info=SourceInfo.outermost({} as Span);
const one=1 as Local,zero=0 as Local;
const local_decls=[{ty:ignored},{ty}];
const live:Statement<unknown>={source_info,kind:{kind:"PlaceMention",PlaceMention:{local:one,projection:[]}},debuginfos:[]};
const skip:Statement<unknown>={source_info,kind:{kind:"StorageLive",StorageLive:zero},debuginfos:[]};
const def:Statement<unknown>={source_info,kind:{kind:"StorageDead",StorageDead:one},debuginfos:[]};
const b0=BasicBlock.new(0),b1=BasicBlock.new(1),b2=BasicBlock.new(2);
const cleanup:mir.UnwindAction={tag:"Cleanup",data:b2};
const drop:TerminatorKind<unknown>={tag:"Drop",place:{local:one,projection:[]},target:b0,unwind:cleanup as unknown as UnwindAction,replace:false,drop:null};
const go:TerminatorKind<unknown>={tag:"Goto",target:b0,loop_hint_attrs:[]};
const branch:TerminatorKind<unknown>={tag:"FalseUnwind",real_target:b1,unwind:cleanup as unknown as UnwindAction};
function block(statements:Statement<unknown>[],kind:TerminatorKind<unknown>,edges:BasicBlock[],action:mir.UnwindAction|null){
  return {statements,terminator:{kind,source_info,successors(){return new IndexFilter(new Iterator(edges));},unwind(){return action;}}};
}
function variable(key:RegionVid){return {as_var(){return key;}} as Region<unknown> & {as_var():RegionVid};}
const tcx:TyCtxt<unknown>={for_each_free_region(t,f){f(variable(other));if(t===ty)f(variable(target));}};
let path="";
const regioncx:RegionInferenceContext<unknown>={region_contains_point(r,p){
  path+=p.block+"."+p.statement_index+",";
  return r===target;
}};
const start:Location={block:b0,statement_index:0};
function run(body:Body<unknown>,r=target){
  path="";
  const reason=find(body,regioncx,tcx,r,start);
  if(!reason)console.log("none",path);
  else if("LiveVar" in reason)console.log("live",reason.LiveVar[0],reason.LiveVar[1].statement_index,path);
  else console.log("drop",reason.DropVar[0],reason.DropVar[1].block,path);
}
const back=block([],go,[b0],null),end=block([],drop,[b0,b2],cleanup);
run({local_decls,basic_blocks:[block([skip,live],go,[b0],null)]});
run({local_decls,basic_blocks:[block([def,live],go,[b0],null)]});
run({local_decls,basic_blocks:[block([],branch,[b1,b2],cleanup),back,end]});
run({local_decls,basic_blocks:[end]});
run({local_decls,basic_blocks:[end]},other);
const split:TerminatorKind<unknown>={tag:"FalseEdge",real_target:b1,imaginary_target:b2};
run({local_decls,basic_blocks:[block([],split,[b1,b2],null),block([skip,live],go,[b0],null),end]});
