import {PassCtx,specialize} from "../output/rustc_mir_transform/src";
import {RemovePlaceMention} from "../output/rustc_mir_transform/src/remove_place_mention";
import {RemoveStorageMarkers} from "../output/rustc_mir_transform/src/remove_storage_markers";
import type {TyCtxt} from "../output/rustc_mir_transform/src/@pass_manager";
import {OptimizeAttr} from "../output/rustc_attr_ir/src/data_structures.OptimizeAttr.enum";
import type {DefId} from "../output/rustc_span/src/def_id.types";
import {BasicBlockData,type Body,type StatementKind,type Local,type SourceInfo,type Place} from "../output/rustc_middle/src/mir";
import {BasicBlocks} from "../output/rustc_middle/src/mir/basic_blocks.api";
import {Statement} from "../output/rustc_middle/src/mir/statement.api";
import type {Terminator} from "../output/rustc_middle/src/mir/terminator.types";
import type {MirSource} from "../output/rustc_middle/src/mir/mod.types";
import {onTrace,Vec} from "../src/flow";
import {Arc} from "../src/collections";

// Only the query and session providers are test data. Count every read
// to catch speculative evaluation and missing short circuits.
const id={} as DefId;
let attrs=true,level=3,lifetime=false,opt=OptimizeAttr.Default as OptimizeAttr;
let levels=0,queries=0,markers=0;
const flags:[string,boolean][]=[];
const unstable_opts={mir_enable_passes:new Vec(flags),mir_preserve_ub:false};
const tcx={
  sess:{
    opts:{unstable_opts},
    emit_lifetime_markers(){markers++;return lifetime;},
    mir_opt_level(){levels++;return level;},
  },
  def_kind(key:DefId){
    if(key!==id)throw Error("wrong query key");
    return {has_codegen_attrs(){return attrs;}};
  },
  codegen_fn_attrs(key:DefId){
    if(key!==id||!attrs)throw Error("unexpected attribute query");
    queries++;
    return {optimize:opt};
  }
} as unknown as TyCtxt<unknown>;

const should_run_pass=specialize(RemovePlaceMention);
const a=new RemovePlaceMention<unknown>(),d=new RemoveStorageMarkers<unknown>();
console.log(a.name(),a.profiler_name(),d.name(),d.profiler_name(),a.is_mir_dump_enabled());
for(const enabled of [false,true])for(let n=0;n<=3;n++){
  attrs=enabled;
  level=n;
  for(const value of [OptimizeAttr.Default,OptimizeAttr.DoNotOptimize,OptimizeAttr.Speed,OptimizeAttr.Size]){
    opt=value;
    levels=queries=markers=0;
    const ctx=PassCtx.for_body(tcx,id);
    console.log(ctx.mir_opt_level(),levels,queries,should_run_pass(d,ctx),markers);
  }
}

const ctx=PassCtx.for_body(tcx,id);
console.log(should_run_pass(a,ctx),should_run_pass(d,ctx));
unstable_opts.mir_preserve_ub=true;
lifetime=true;
console.log(should_run_pass(a,ctx),should_run_pass(d,ctx));
const end=onTrace(({pattern,value,fields})=>console.log(pattern,fields?.pass??"-",typeof value==="string"?value:"source"));
flags.push([a.name(),false],[a.name(),true],["觀察 🦀",true],[d.name(),false]);
console.log(should_run_pass(a,ctx),should_run_pass(d,ctx));

const source_info={} as SourceInfo,term={} as Terminator<unknown>;
const data=BasicBlockData.new(term,false);
function dbg(n:number){return {tag:"InvalidAssign" as const,data:n as Local};}
function add(kind:StatementKind<unknown>,n:number){
  const item=Statement.new(source_info,kind);
  item.debuginfos.push(dbg(n));
  data.statements.push(item);
}
add({tag:"Nop"},0);
add({tag:"PlaceMention",data:{local:1 as Local,projection:[] as unknown as Place<unknown>["projection"]}},1);
add({tag:"ConstEvalCounter"},2);
add({tag:"Nop"},3);
add({tag:"StorageLive",data:2 as Local},4);
add({tag:"StorageDead",data:1 as Local},5);
add({tag:"Nop"},6);
data.after_last_stmt_debuginfos.push(dbg(7));
const blocks=BasicBlocks.new([data]);
const body:Body<unknown>={source:{} as MirSource<unknown>,basic_blocks:blocks};
function dump(){
  for(const stmt of data.statements.as_slice()){
    let row=stmt.kind.tag+":";
    for(const d of stmt.debuginfos.as_slice())if(d.tag==="InvalidAssign")row+=Number(d.data);
    console.log(row);
  }
  let row="end:";
  for(const d of data.after_last_stmt_debuginfos.as_slice())if(d.tag==="InvalidAssign")row+=Number(d.data);
  console.log(row);
}
const cache=blocks.cfg_cache();
a.run_pass(tcx,body);
dump();
d.run_pass(tcx,body);
dump();
const q=blocks.cfg_cache();
console.log(Arc.ptr_eq(cache,q));
cache.release();
q.release();
end();
