import {Clause,ClauseCast} from "./trait-cast";
import {codegen_select_candidate} from "../output/rustc_traits/src/codegen";
import {Err,Ok,ObligationCause,type ErrorGuaranteed,type InferCtxt,type TyCtxt,type FulfillmentError,type PredicateObligation,type SelectionContext} from "../output/rustc_traits/src/codegen.inputs";
import type {ImplSource as Source} from "../output/rustc_middle/src/traits/mod.impl";
import {ImplSource,type BuiltinImplSource,type DefId} from "../output/rustc_middle/src/traits/mod.impl.inputs";
import {ThinVec} from "../src/collections";
import {traceEvents} from "./trace-events";

interface Ctx{
    Predicate:string;
    TraitRef:Clause;
    TraitClause:string;
    GenericArgs:readonly string[];
    TypingEnv:number;
    SelectionErrorData:string;
}
// Opaque Rust identities. Codegen must forward the same values to the host.
const id={} as DefId,builtin={} as BuiltinImplSource,guar={} as ErrorGuaranteed;
const args=["生命週期"],trait_ref=new Clause("候選🦀"),key={typing_env:7,value:trait_ref};
class Env{caller_bounds(){return {}}}
const env=new Env();
type O=PredicateObligation<Ctx>;
type E=FulfillmentError<Ctx>;
type Impl=Source<Ctx,void>;
function nested(predicate:string,span:bigint):O{
    return {predicate,cause:ObligationCause.misc(span,{local_def_index:1}),param_env:env,recursion_depth:1};
}
class Ambiguous{
    readonly kind="Ambiguity";
    constructor(readonly overflow:boolean|null){}
}
class Cycle{
    readonly kind="Cycle";
    constructor(readonly data:O[]){}
}
class Problems{
    items:E[]=[];
    no_errors(){return this.items.length===0}
    as_slice(){return this.items}
}
const problems=new Problems();
const state={calls:"",action:"",infer:false,delayed:"",diagnostic:"",events:0,span:0n,arena:0};
const selection:SelectionContext<Ctx>={
    select(o){
        if(o.predicate!==trait_ref.name||o.param_env!==env||o.recursion_depth!==0||o.cause.span!==0n)throw Error("input obligation");
        state.calls+="s";
        if(state.action==="missing")return Err({kind:"Unimplemented"});
        if(state.action==="other")return Err({kind:"Overflow",data:"遞迴"});
        if(state.action==="ambiguous")return Ok(null);
        const children=ThinVec.collect([nested("甲",8n),nested("乙",9n)]);
        if(state.action==="builtin")return Ok(ImplSource.Builtin<Ctx,O>(builtin,children));
        if(state.action==="param")return Ok(ImplSource.Param<Ctx,O>(children));
        return Ok(ImplSource.UserDefined<Ctx,O>({impl_def_id:id,args,nested:children}));
    }
};
class Diagnostics{
    report_overflow_obligation(o:O,suggest:boolean):never{
        state.span=o.cause.span;
        state.diagnostic=o.predicate+String(suggest);
        throw Error("overflow");
    }
    report_overflow_obligation_cycle(cycle:readonly O[]):never{
        state.diagnostic=cycle[0].predicate+cycle[1].predicate;
        throw Error("cycle");
    }
}
const diagnostics=new Diagnostics();
class Engine{
    register_obligation(o:O){state.calls+=o.predicate}
    evaluate_obligations_error_on_ambiguity(){state.calls+="e";return problems}
}
const engine=new Engine();
class SelectionFactory{
    new(icx:InferCtxt<Ctx>){if(icx!==infcx)throw Error("inference");return selection}
}
const cast=new ClauseCast<TyCtxt<Ctx>>(state);
const infcx:InferCtxt<Ctx>={
    SelectionContext:new SelectionFactory(),
    ObligationCtxt:{new_with_diagnostics(icx){if(icx!==infcx)throw Error("diagnostics");return engine}},
    err_ctxt(){return diagnostics},
    deeply_resolve_ignoring_regions(value){state.calls+="r";return value},
};
class Builder{
    ignoring_regions(){state.calls+="i";return this}
    build_with_typing_env(e:number){
        if(e!==key.typing_env)throw Error("typing env");
        state.calls+="b";
        return {infcx,param_env:env};
    }
}
const builder=new Builder();
const delayed={
    span_delayed_bug(span:bigint,message:string){state.span=span;state.delayed=message;return guar},
};
const tcx:TyCtxt<Ctx>={
    debug_assert_fully_normalized(e,t){
        if(e!==key.typing_env||t!==trait_ref)throw Error("normalization");
        state.calls+="n";
    },
    infer_ctxt(){return builder},
    from_trait_ref:cast,
    def_span(d){if(d!==id)throw Error("def_id");state.calls+="d";return 12n},
    Span:{is_dummy(span){return span===0n}},
    erase_and_anonymize_regions(item){
        state.calls+="a";
        return Object.assign(item,{has_non_region_infer(){return state.infer}});
    },
    dcx(){return delayed},
    arena:{alloc(item){state.arena++;state.calls+="!";return item}},
};
cast.context=tcx;
function query(action:string,errors:E[]=[],infer=false,f:typeof codegen_select_candidate<Ctx>=codegen_select_candidate){
    state.calls="";
    state.action=action;
    state.infer=infer;
    problems.items=errors;
    return f(tcx,key);
}
function success(action:string,expected:string):Impl{
    const result=query(action);
    if(!result.ok||state.calls!==expected)throw Error("resolution "+state.calls);
    return result.value;
}
function failure(action:string,tag:string,errors:E[]=[],infer=false){
    const result=query(action,errors,infer);
    if(result.ok||result.error.kind!==tag)throw Error("failure");
    return result.error;
}
function raises(action:string,expected:string,errors:E[]=[],infer=false){
    try{query(action,errors,infer)}
    catch(e){
        if(String(e).includes(expected))return;
        throw e;
    }
    throw Error("missing diagnostic");
}
const {events,off}=traceEvents();
const user=success("user","nibus甲乙dera!");
if(user.tag!=="UserDefined"||user.nested.impl_def_id!==id||user.nested.args!==args||user.nested.nested.len()!==2)throw Error("user");
const param=success("param","nibus甲乙era!");
if(param.tag!=="Param"||!(param.data instanceof ThinVec)||param.data.len()!==2)throw Error("parameter");
const bi=success("builtin","nibus甲乙era!");
if(bi.tag!=="Builtin"||bi.data!==builtin||bi.other.len()!==2)throw Error("builtin");
failure("ambiguous","Ambiguity");
failure("missing","Unimplemented");
raises("other","Encountered error");
const a=nested("丙",0n),b=nested("丁",9n);
failure("param","Unimplemented",[{code:{kind:"Select"},obligation:a},{code:new Ambiguous(null),obligation:a}]);
raises("user","overflow",[{code:new Ambiguous(false),obligation:a}]);
if(state.span!==12n||state.diagnostic!=="丙false")throw Error("dummy span");
raises("user","overflow",[{code:new Ambiguous(true),obligation:b}]);
if(b.cause.span!==9n||String(state.diagnostic)!=="丁true")throw Error("real span");
raises("param","overflow",[{code:new Ambiguous(true),obligation:nested("戊",0n)}]);
if(BigInt(state.span)!==0n)throw Error("no impl");
raises("builtin","cycle",[{code:new Cycle([a,b]),obligation:b}]);
if(String(state.diagnostic)!=="丙丁")throw Error("cycle");
const invalid=failure("user","UnconstrainedParam",[],true);
if(invalid.kind!=="UnconstrainedParam"||invalid.data!==guar||state.span!==12n||state.delayed!=="this impl has unconstrained generic parameters")throw Error("inference");
raises("param","entered unreachable",[],true);
off();
for(const event of events){
    if(!event.fields||!("selection" in event.fields)||event.fields.selection!=="?"||event.pattern!=="")throw Error("selection trace");
    state.events++;
}
if(state.events!==10||state.arena!==3)throw Error("missing events or leaked allocation");
console.log(trait_ref.name,state.diagnostic,state.events,state.arena);
export type {Ctx};
export function testCandidate(f:typeof codegen_select_candidate<Ctx>){
    const result=query("param",[],false,f);
    if(!result.ok||result.value.tag!=="Param"||String(state.calls)!=="nibus甲乙era!")throw Error("provider selected the wrong source");
    return result.value.tag;
}
