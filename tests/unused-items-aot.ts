import {check_unused_traits} from "../output/rustc_hir_analysis/src/check_unused";
import {DefKind,UnordSet,type TyCtxt,type LocalDefId,type DiagCtxtHandle,type Level,type Span} from "../output/rustc_hir_analysis/src/check_unused.imports";
import {UNUSED_IMPORTS} from "../output/rustc_lint_defs/src/builtin";
import {Ok,Err} from "../src/compat";
import {Location} from "../src/host-api";
const level={} as Level,dcx={} as DiagCtxtHandle;
const id=(local_def_index:number)=>({local_def_index});
const site=Location.caller("分析🦀.rs",2,5);
function sourceSpan(n:number){return {is_dummy(){return n===4;}} as Span;}
const hidden=sourceSpan(5),valid=sourceSpan(6),missing=sourceSpan(7);
let log="",requests=0;
const tcx:TyCtxt<unknown>={
  sess:{source_map(){return {span_to_snippet(sp){requests++;return sp===valid?Ok("crate::範例🦀"):Err("unavailable");}};}},
  hir_body_owners(){return [id(1),id(2),id(9)];},
  used_trait_imports(item){
    const items=UnordSet.default<LocalDefId>();
    if(item.local_def_index!==9){
      items.insert(id(1));items.insert(id(2));items.insert(id(1));
    }
    return items;
  },
  resolutions(){return {maybe_unused_trait_imports:{iter(){return [id(1),id(2),id(3),id(4),id(5),id(6),id(7)];}}};},
  def_kind(){return DefKind.Use;},
  visibility(k){return {is_public(){return k.local_def_index===3;}};},
  def_span(k){
    const n=k.local_def_index;
    if(n<4)throw Error("filtered import");
    return n===5?hidden:n===6?valid:n===7?missing:sourceSpan(n);
  },
  local_def_id_to_hir_id(k){return {owner:{def_id:k},local_id:{index(){return 0;}}};},
  emit_node_span_lint(lint,k,sp,message){
    if(lint!==UNUSED_IMPORTS)throw Error("lint identity");
    log+=k.owner.def_id.local_def_index+",";
    if(sp===hidden)return;
    const result=message.into_diag(dcx,level,site);
    const data=result.diag!;
    if(data.level!==level||result.dcx!==dcx||data.emitted_at.file!=="分析🦀.rs")throw Error("diagnostic context");
    console.log(data.messages[0][0]);
  },
};
check_unused_traits(tcx);
console.log(log,requests);
