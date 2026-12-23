import {RemoveStorageMarkers} from "../output/rustc_mir_transform/src/remove_storage_markers";
import {RemovePlaceMention} from "../output/rustc_mir_transform/src/remove_place_mention";
import type {ConstValue,UnevaluatedConst} from "../output/rustc_middle/src/mir/consts.types";
import {PassCtx,specialize} from "../output/rustc_mir_transform/src";
import {StripDebugInfo} from "../output/rustc_mir_transform/src/strip_debuginfo";
import type {Body,TyCtxt} from "../output/rustc_mir_transform/src/@strip_debuginfo";
import {MirStripDebugInfo as Mode} from "../output/rustc_session/src/config.MirStripDebugInfo.enum";
import {BasicBlockData,type Place,type SourceInfo} from "../output/rustc_middle/src/mir";
import {BasicBlocks} from "../output/rustc_middle/src/mir/basic_blocks.api";
import {Statement} from "../output/rustc_middle/src/mir/statement.api";
import {TerminatorKind} from "../output/rustc_middle/src/mir/syntax.variants.TerminatorKind";
import type {Terminator} from "../output/rustc_middle/src/mir/terminator.types";
import type {Local,Span,SourceScope,VarDebugInfo,Ty,TyConst} from "../output/rustc_middle/src/mir/mod.view";
import type {LocalDecl,MirSource} from "../output/rustc_middle/src/mir/mod.types";
import {Arc,Indexed,OwnedVec} from "../src/collections";
import {onTrace,Vec} from "../src/flow";

const pass=new StripDebugInfo<unknown>();
const should_run_pass=specialize(StripDebugInfo);
const unstable_opts={mir_enable_passes:new Vec<[string,boolean]>([]),mir_preserve_ub:false,mir_strip_debuginfo:Mode.None};
const tcx={sess:{opts:{unstable_opts}}} as unknown as TyCtxt<unknown>;
const source={} as MirSource<unknown>;
let traces=0;
const end=onTrace(({value})=>{
  if(value!==source)throw Error("wrong body in trace");
  traces++;
});
const ctx=new PassCtx(tcx.sess,1);
const span={} as Span,source_info={span,scope:0 as SourceScope};
const ty={} as Ty<unknown>;
function run(mode:Mode,kind:TerminatorKind<unknown>){
  unstable_opts.mir_strip_debuginfo=mode;
  const data=BasicBlockData.new({kind} as unknown as Terminator<unknown>,false);
  const place={local:1 as Local,projection:[] as unknown as Place<unknown>["projection"]};
  const info={} as SourceInfo;
  const stmt=Statement.new(info,{tag:"ConstEvalCounter"});
  const live=Statement.new(info,{tag:"StorageLive",data:2 as Local});
  live.debuginfos.push({tag:"InvalidAssign",data:2 as Local});
  data.statements.push(live);
  data.statements.push(Statement.new(info,{tag:"PlaceMention",data:place}));
  data.statements.push(stmt);
  const blocks=BasicBlocks.new([data]),cache=blocks.cfg_cache();
  const var_debug_info=OwnedVec.new<VarDebugInfo<unknown>>();
  const local_decls=Indexed.from_fn_n((_:Local)=>({} as LocalDecl<unknown>),66);
  for(const n of [0,1,2,3,32,65]){
    const local=n as Local;
    var_debug_info.push({name:"變數🙂"+n,source_info,argument_index:null,composite:null,
      value:{kind:"Place",Place:{local,projection:n===2?[{kind:"Index",Index:32 as Local}]:[]}}});
    stmt.debuginfos.push({tag:"InvalidAssign",data:local});
    data.after_last_stmt_debuginfos.push({tag:"InvalidAssign",data:local});
  }
  var_debug_info.push({name:"常數",source_info,argument_index:null,composite:null,
    value:{kind:"Const",Const:{span,user_ty:null,const_:{tag:"Ty",data:[ty,{} as TyConst<unknown>]}}}});
  var_debug_info.push({name:"y",source_info,argument_index:null,composite:null,
    value:{kind:"Const",Const:{span,user_ty:null,const_:{tag:"Val",data:[{} as ConstValue,ty]}}}});
  var_debug_info.push({name:"z",source_info,argument_index:null,composite:null,
    value:{kind:"Const",Const:{span,user_ty:null,const_:{tag:"Unevaluated",data:[{} as UnevaluatedConst<unknown>,ty]}}}});
  stmt.debuginfos.push({tag:"AssignRef",data:[1 as Local,place]});
  const body={source,arg_count:2,basic_blocks:blocks,var_debug_info,local_decls} as unknown as Body<unknown>;
  new RemoveStorageMarkers().run_pass(tcx,body);
  new RemovePlaceMention().run_pass(tcx,body);
  if(data.statements.as_slice().length!==1||data.statements.as_slice()[0]!==stmt)
    throw Error("the two prior filters must preserve the counter");
  pass.run_pass(tcx,body);
  const next=blocks.cfg_cache();
  console.log(mode,kind.tag,should_run_pass(pass,ctx),Arc.ptr_eq(cache,next));
  cache.release();
  next.release();
  let names="";
  for(const item of var_debug_info.iter())names+=item.name;
  console.log(names);
  for(const items of [stmt.debuginfos,data.after_last_stmt_debuginfos]){
    let keys="";
    for(const item of items.as_slice())if(item.tag==="InvalidAssign")keys+=Number(item.data)+",";else keys+="R";
    console.log(keys);
  }
}
for(const mode of [Mode.None,Mode.LocalsInTinyFunctions,Mode.AllLocals]){
  run(mode,{tag:TerminatorKind.Return});
  run(mode,{tag:TerminatorKind.Unreachable});
}
end();
console.log(traces);
