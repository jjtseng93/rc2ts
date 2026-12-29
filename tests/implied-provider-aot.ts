import {into_iter,type IntoIter} from "../src/host-api";
import {provide} from "../output/rustc_traits/src/implied_outlives_bounds";
import {type Providers,type Key} from "../output/rustc_middle/src/queries.bounds";
import {InferCtxtBuilderExt} from "../output/rustc_trait_selection/src/infer.goals";
import type {InferCtxt as CanonicalInference} from "../output/rustc_infer/src/infer/mod.goals";
import type {Canonical,CanonicalQueryResponse,CanonicalVarValues,Handle} from "../output/rustc_middle/src/infer/canonical.goals";
import type {ObligationCtxt} from "../output/rustc_trait_selection/src/traits/implied_outlives_bounds.query";
import type {OutlivesBound} from "../output/rustc_middle/src/traits/query.bounds";
import type {ImpliedOutlivesBounds} from "../output/rustc_middle/src/traits/query.bounds.op";
import {type CanonicalImpliedOutlivesBoundsGoal,NoSolution} from "../output/rustc_middle/src/traits/query.bounds.goal";
import {InferCtxtExt} from "../output/rustc_trait_selection/src/traits/outlives_bounds";
import type {InferCtxt} from "../output/rustc_trait_selection/src/traits/@outlives_bounds";
import type {ObligationCause} from "../output/rustc_middle/src/traits/mod.cause";
import type {LocalDefId} from "../output/rustc_middle/src/traits/mod.cause.inputs";

type Goal=CanonicalImpliedOutlivesBoundsGoal<Ctx>;
type Answer=CanonicalQueryResponse<Ctx,OutlivesBound<Ctx>[]>;
interface Ctx {
    ParamEnv:Env;
    ParamEnvAnd:Input;
    CanonicalInput:Goal;
    CanonicalResponse:Answer;
    GenericArgs:readonly string[];
    QueryRegionConstraints:readonly string[];
    OpaqueTypeKey:object;
    NoSolution:NoSolution;
    TypeError:string;
    Ty:Type;
    TypeOutlivesConstraint:string;
    ParamTy:string;
    AliasTy:Type;
    Region:number;
    Certainty:boolean;
    PredicateObligation:number;
}
class Normalized<T>{readonly ok=true;constructor(readonly value:T){}}
class Computed<T>{readonly ok=true;constructor(readonly value:T){}}
class Canonicalized<T>{readonly ok=true;constructor(readonly value:T){}}
class Instantiated<T>{readonly ok=true;constructor(readonly value:T){}}
class Bad{readonly ok=false;readonly error=NoSolution}
class Type{
    constructor(readonly name:string){}
    has_non_region_infer(){return false}
}
class Env{
    and(input:ImpliedOutlivesBounds<Ctx>){return new Input(this,input);}
}
class GoalValue{readonly max_universe=0;readonly var_kinds:readonly Handle<Ctx>[]=[];constructor(readonly value:Input){}}
class InstantiatedKey<K>{constructor(readonly value:K,readonly args:CanonicalVarValues<Ctx>){}}
class Input{
    constructor(readonly param_env:Env,readonly value:ImpliedOutlivesBounds<Ctx>){}
}
class Bound{
    readonly tag="RegionSubParam";
    constructor(readonly data:[number,string]){}
    has_placeholders(){return this.data[0]===0}
}
class State implements CanonicalInference<Ctx>{
    log="";
    instantiate_canonical<K>(span:bigint,key:Canonical<Ctx,K>){
        if(span!==0n||key.max_universe!==0)throw Error("incorrect canonicalization");
        this.log+="i";
        return new InstantiatedKey(key.value,{var_values:key.var_kinds});
    }
    clone_registered_type_outlives_constraints(){this.log+="h";return ["extra"];}
}
class Stored<V>{
    readonly var_values:string[]=[];
    readonly region_constraints:string[]=[];
    readonly certainty=true;
    readonly opaque_types:[]=[];
    constructor(readonly value:V){}
}
class CanonicalResponse<V>{
    readonly max_universe=0;
    constructor(readonly var_kinds:readonly Handle<Ctx>[],readonly value:Stored<V>){}
}
class Context implements ObligationCtxt<Ctx>{
    constructor(readonly infcx:State){}
    readonly Unnormalized=class{static new_wip(value:Type){return {value}}};
    deeply_normalize(cause:ObligationCause<Ctx>,env:Env,input:{value:Type}){
        if(cause.span!==0n||!(env instanceof Env))throw Error("wrong cause");
        this.infcx.log+="n";
        if(input.value.name==="invalid")return {ok:false as const,error:[]};
        return new Normalized(new Type("normalized:"+input.value.name));
    }
    compute_implied_outlives_bounds_inner(cx:ObligationCtxt<Ctx>,env:Env,ty:Type,normalized:Type,span:bigint){
        if(cx!==this||!(env instanceof Env)||normalized.name!=="normalized:"+ty.name||span!==0n)throw Error("wrong operation");
        this.infcx.log+="c";
        if(ty.name==="missing")return new Bad();
        return new Computed([new Bound([0,"placeholder"]),new Bound([1,ty.name])]);
    }
    consider_implied_bounds_hack_for_ty(cx:ObligationCtxt<Ctx>,ty:Type,get:()=>string[]){
        if(cx!==this)throw Error("wrong receiver");
        const a=get();
        return [new Bound([2,ty.name+"-"+a[0]])];
    }
    make_canonicalized_query_response<V>(args:CanonicalVarValues<Ctx>,value:V){
        this.infcx.log+="r";
        return new Canonicalized(new CanonicalResponse(args.var_values,new Stored(value)));
    }
}
class Builder extends InferCtxtBuilderExt<Ctx,Context>{
    constructor(readonly state:State){super()}
    readonly ObligationCtxt=class{
        static new(cx:CanonicalInference<Ctx>){
            if(!(cx instanceof State))throw Error("foreign inference context");
            return new Context(cx);
        }
    };
    build(_mode:Handle<Ctx>){return this.state;}
}
class Queries{
    readonly state=new State();
    readonly providers:Providers<Ctx>={};
    constructor(){provide(this.providers)}
    infer_ctxt(){return new Builder(this.state)}
    def_span(id:LocalDefId){if(id.local_def_index!==42)throw Error("wrong body");return 9n;}
    implied_outlives_bounds(input:Key<Goal,boolean>){
        return this.providers.implied_outlives_bounds!(this,input);
    }
}
class Inference implements InferCtxt<Ctx>{
    readonly tcx=new Queries();
    deeply_resolve_via_unification_table(ty:Type){return ty;}
    canonicalize_query(value:Input):Goal{
        return {canonical:new GoalValue(value),typing_mode:[{}]};
    }
    instantiate_nll_query_response_and_region_obligations(cause:ObligationCause<Ctx>,env:Env,_values:unknown,response:Answer){
        if(!(response instanceof CanonicalResponse)||cause.span!==9n||!(env instanceof Env))throw Error("foreign response, environment or span");
        return new Instantiated({value:{bounds:response.value.value,certainty:response.value.certainty},obligations:[]});
    }
    register_solver_region_constraint(){throw Error("unexpected solver constraint");}
    register_outlives_constraint(){throw Error("unexpected predicate");}
    register_region_eq_constraint(){throw Error("unexpected equality");}
}

export function run(disable:boolean){
    const cx=new Inference();
    const values=into_iter([new Type("invalid"),new Type("missing"),new Type("蟹🦀")]);
    const iter=InferCtxtExt.implied_bounds_tys<Ctx,IntoIter<Type>>(cx,{local_def_index:42},new Env(),values,disable);
    if(cx.tcx.state.log!=="")throw Error("eager providers");
    let out="";
    for(let a=iter.next();a!==null;a=iter.next()){
        if(a.tag!=="RegionSubParam")throw Error("wrong result");
        out+=a.data[1]+",";
    }
    return out+cx.tcx.state.log;
}
console.log(run(true),run(false));
