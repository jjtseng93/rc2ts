import {CanonAbi,ArmCall} from "../output/rustc_abi/src/canon_abi"
import {test_abi} from "../output/rustc_passes/src/abi_test"
import {RustcAbiAttrKind as K,DefKind,RustcAbi,ty,TyKind,type Diagnostic,type FnAbi,type Ty,type LocalDefId,type TyCtxt} from "../output/rustc_passes/src/abi_test.inputs"
import {type InferCtxtErrorExt} from "../output/rustc_passes/src/layout_test.inputs"
import {type TyCtxt as Query,TypeVisitor} from "../output/rustc_middle/src/ty/instance.resolve.inputs"
import type {DefId} from "../output/rustc_middle/src/ty/@generic_args"
import {Ok,Err} from "../src/compat"
import {TraitErrors,type InferCtxt,type Solver,type TyCtxt as BoundCtxt} from "../output/rustc_trait_selection/src/traits/engine.bounds"

const log:string[]=[]
function unexpected():never{throw Error("unexpected solver method")}
function need(t:boolean){if(!t)throw Error("invalid ABI fixture")}
let enabled=false,next=false,failure=0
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
    into():DefId{return {index:this.local_def_index as DefId["index"],krate:0 as DefId["krate"]}}
}
const item=new Key(12),absent=new Key(14)
type V=TypeVisitor<Query<number>>
class Arg{
    constructor(readonly value:number){}
    debug(){return String(this.value)}
    visit_with(v:V){v.visit_ty(this)}
    super_visit_with(_v:V){log.push("length")}
}
class Args{
    readonly items:Arg[]
    constructor(input:readonly Arg[]){this.items=Array.from(input)}
    debug(){return "args"}
    has_escaping_bound_vars(){return false}
    visit_with(v:V){for(const arg of this.items)arg.visit_with(v)}
}
class Payload{
    readonly tag=RustcAbi
    readonly attr_span=5n
    kind=K.Debug
}
class Parsed{
    readonly tag=0
    readonly v0=new Payload()
}
class ABI implements FnAbi{
    args=[this,this]
    ret=this
    c_variadic=false
    fixed_count=2
    conv:CanonAbi=CanonAbi.Arm(ArmCall.Aapcs)
    can_unwind=false
    eq_abi(other:object){log.push("eq");return other===this||failure!==6}
    constructor(readonly name:string){}
    debug(pretty:boolean){need(pretty);return this.name}
}
const first=new ABI("left"),second=new ABI("right")
class Value implements Ty{
    constructor(readonly pair:boolean,readonly num:number){}
    kind():ReturnType<Ty["kind"]>{
        if(failure===8)return {tag:TyKind.Bool}
        if(this.pair)return {tag:ty.Tuple,fields:failure===9?[left]:[left,right]}
        return {tag:ty.FnPtr,sig_tys:this,hdr:this}
    }
    with(h:object){need(h===this);return this}
    display(){return "蟹🦀"}
    into(){return this}
    has_escaping_bound_vars(){return false}
}
const left=new Value(false,1),right=new Value(false,2),pair=new Value(true,0)
let value=left
const attr=new Parsed()
let current:DefKind.Fn|DefKind.AssocFn|DefKind.TyAlias|DefKind.Mod=DefKind.Fn
class Context implements TyCtxt{
    declare Ty:Arg
    declare Clauses:Arg
    declare ErrorGuaranteed:{}
    readonly BoundVarKinds=[] as const
    sess={opts:{unstable_opts:{enforce_type_length_limit:true}}}
    mk_predicate(from:Parameters<TyCtxt["mk_predicate"]>[0]){
        need(from.value.Clause.WellFormed===value&&from.bound_vars.length===0)
        return predicate
    }
    features(){return {rustc_attrs(){return enabled}}}
    hir_crate_items(){need(enabled);return {definitions(){return [absent,item]}}}
    local_def_id_to_hir_id(id:LocalDefId){return id}
    hir_attrs(id:object){return id===absent?[]:[attr]}
    def_kind(){return {tag:current}}
    param_env_normalized_for_post_analysis(id:LocalDefId){need(id===item);return {caller_bounds:[]}}
    generics_of(){return {count(){return 1},debug(){return "defs"},own_params:[{index:0}],parent:null}}
    mk_args(args:readonly Arg[]){return new Args(args)}
    mk_param_from_def(p:{index:number}){return new Arg(p.index)}
    type_length_limit(){return this}
    value_within_limit(n:bigint){need(n===1n);return failure!==3}
    erase_and_anonymize_regions(input:unknown){return input}
    resolve_instance_raw(){log.push("resolve");return failure===4?Err({}):Ok(this)}
    def_id(){return item.into()}
    type_of(id:LocalDefId){need(id===item);return {instantiate_identity(){return {skip_norm_wip(){return value}}}}}
    def_span(id:LocalDefId){return BigInt(id.local_def_index)}
    item_name(){return "蟹🦀"}
    infer_ctxt(){return {build_with_typing_env(env:ty.TypingEnv){need(env.typing_mode[0]==="PostAnalysis");return {infcx,param_env}}}}
    fn_abi_of_instance(q:Parameters<TyCtxt["fn_abi_of_instance"]>[0]){
        need(q.typing_env.typing_mode[0]==="PostAnalysis")
        need(q.value[0]===this&&q.value[1]===ty.List.empty()&&q.value[1].len()===0&&q.value[1].as_slice().length===0)
        return Ok(first)
    }
    fn_abi_of_fn_ptr(q:Parameters<TyCtxt["fn_abi_of_fn_ptr"]>[0]){
        need(q.typing_env.typing_mode[0]==="PostAnalysis")
        need(q.value[1]===ty.List.empty()&&q.value[1].len()===0&&q.value[1].as_slice().length===0)
        log.push("ptr")
        return failure===5?{ok:false as const,error:{to_string(){return "layout"}}}:Ok(q.value[0]===left?first:second)
    }
    dcx(){return this}
    emit_err(d:Diagnostic){log.push(d.span+"="+d.message)}
    span_fatal(span:bigint,msg:string):never{need(span===12n);throw Error(msg)}
}
const tcx=new Context()
function run(n=0){
    failure=n
    try{test_abi(tcx)}catch(e){log.push(String(e))}
}
run()
enabled=true
run();run(3);run(4)
attr.v0.kind=K.AssertEq
current=DefKind.AssocFn
run()
current=DefKind.Mod
run()
current=DefKind.TyAlias
attr.v0.kind=K.Debug
run();run(1);run(5);run(8)
value=pair
attr.v0.kind=K.AssertEq
run();run(6);run(9)
second.conv=CanonAbi.Arm(ArmCall.CCmseNonSecureEntry)
run()
second.conv=CanonAbi.Rust
run()
first.conv=CanonAbi.Rust
second.can_unwind=true
run()
console.log(log.join("|"))
