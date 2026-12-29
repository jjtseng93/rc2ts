import {test_layout} from "../output/rustc_passes/src/layout_test"
import {RustcDumpLayoutKind as K,DefKind,RustcDumpLayout,type TyCtxt,type InferCtxtErrorExt,type TyAndLayout,type LocalDefId,type Attr} from "../output/rustc_passes/src/layout_test.inputs"
import {TraitErrors,type InferCtxt,type Solver,type TyCtxt as BoundCtxt} from "../output/rustc_trait_selection/src/traits/engine.bounds"

const log:string[]=[]
function unexpected():never{throw Error("unexpected solver method")}
function need(t:boolean){if(!t)throw Error("invalid layout fixture")}
let enabled=false,next=false,failure=0,bound=false
const value={display(){return "蟹🦀"},into(){return this},has_escaping_bound_vars(){return bound}}
const param_env={caller_bounds(){return []}}
const predicate={interner:"context"}
const ok=new TraitErrors<object>(null),fail=new TraitErrors<object>([predicate])
const solver:Solver<unknown>={
    register_predicate_obligation(cx,o){
        const code=o.cause.code.code
        need(cx===infcx&&o.recursion_depth===0&&o.param_env===param_env&&o.predicate===predicate)
        if(code===null||code===0||code.WellFormed.Ty!==item||o.cause.span!==12n)throw Error("cause")
        log.push("wf")
    },
    register_predicate_obligations:unexpected,
    try_evaluate_obligations(){log.push("check");return failure===1?fail:ok},
    collect_remaining_errors(){log.push("collect");return failure===2?fail:ok}
}
const inner:BoundCtxt<unknown>={
    solvers:{
        NextFulfillmentCtxt(cx){need(cx===infcx);log.push("next");return solver},
        FulfillmentContext(cx){need(cx===infcx);log.push("old");return solver},
    },
    TraitRef:{new:unexpected,upcast_from:unexpected},TypingMode:{non_body_analysis:unexpected},ty:{ParamEnv:{empty(){return param_env}}},
    infer_ctxt:unexpected,next_trait_solver_globally(){return false},require_lang_item:unexpected
}
const infcx:InferCtxt<unknown>&InferCtxtErrorExt={
    tcx:inner,next_trait_solver(){return next},
    at:unexpected,relate_raw:unexpected,evaluate_obligation_no_overflow:unexpected,deeply_resolve_ignoring_regions:unexpected,probe:unexpected,
    err_ctxt(){return {report_fulfillment_errors(errors){need(errors[0]===predicate);log.push("report")}}}
}
class Key implements LocalDefId{
    constructor(readonly local_def_index:number){}
    to_def_id(){return {krate:0,index:this.local_def_index}}
}
const item=new Key(12),ignored=new Key(13),absent=new Key(14)
class Dump{
    readonly tag=RustcDumpLayout
    readonly v0=[K.Align,K.BackendRepr,K.Debug,K.HomogenousAggregate,K.LargestNiche,K.Size]
}
class Parsed<K extends 0|1|2>{
    constructor(readonly tag:K,readonly v0:Dump){}
}
const attrs:Attr[]=[new Parsed(2,new Dump()),new Parsed(0,new Dump())]
class Desc{
    constructor(readonly label:string){}
    debug(pretty:boolean){return pretty?"pretty "+this.label:this.label}
}
const data={pointer_size(){return {}}}
const layout:TyAndLayout={
    align:new Desc("a"),backend_repr:new Desc("repr"),largest_niche:new Desc("n"),size:new Desc("s"),
    debug(pretty){return pretty?"dump":"compact"},
    homogeneous_aggregate(cx){
        need(cx.tcx()===tcx&&cx.data_layout()===data&&cx.typing_env().typing_mode[0]==="Codegen")
        if(failure===4)cx.handle_layout_err(err,12n,value)
        return new Desc("aggregate")
    }
}
const err={to_string(){return "overflow"}}
const tcx:TyCtxt={
    BoundVarKinds:[],
    mk_predicate(from){need(from.value.Clause.WellFormed===value&&from.bound_vars.length===0);return predicate},
    features(){return {rustc_attrs(){return enabled}}},
    hir_crate_items(){need(enabled);return {definitions(){return [ignored,item,absent]}}},
    local_def_id_to_hir_id(id){return id},hir_attrs(id){return id===absent?[]:attrs},
    def_kind(id){return id===ignored?DefKind.Const:DefKind.Struct},
    param_env_normalized_for_post_analysis(id){need(id===item);return {caller_bounds:[]}},
    type_of(id){need(id===item);return {instantiate_identity(){return {skip_norm_wip(){return value}}}}},
    def_span(id){return BigInt(id.index)},data_layout(){return data},
    normalize_erasing_regions(env,t){need(t.value===value&&env.typing_mode[0]==="Codegen");return value},
    infer_ctxt(){return {build_with_typing_env(env){need(env.typing_mode[0]==="Codegen");return {infcx,param_env}}}},
    layout_of(q){need(q.value===value);return failure===3?{ok:false,err}:{ok:true,value:layout}},
    dcx(){return {span_err(span,msg){need(span===12n);log.push(msg)}}}
}
test_layout(tcx)
enabled=true
test_layout(tcx)
next=true
for(failure=1;failure<=4;failure++)try{test_layout(tcx)}catch(e){if(failure!==4)throw e;log.push(String(e))}
bound=true
try{test_layout(tcx)}catch(e){if(!String(e).includes("escaping bound vars"))throw e;log.push("bound")}
console.log(log.join("|"))
