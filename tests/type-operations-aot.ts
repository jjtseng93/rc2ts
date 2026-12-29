import {provide} from "../output/rustc_traits/src/type_op";
import type {Providers} from "../output/rustc_middle/src/queries.operations";
import {NoSolution} from "../output/rustc_type_ir/src/solve/mod.NoSolution";
import {InferCtxtBuilderExt} from "../output/rustc_trait_selection/src/infer.goals";
import type {InferCtxt} from "../output/rustc_infer/src/infer/mod.goals";
import type {Handle,Canonical,CanonicalVarValues,CanonicalQueryInput} from "../output/rustc_middle/src/infer/canonical.goals";
import type {ObligationCause} from "../output/rustc_middle/src/traits/mod.cause";
import type {Obligation} from "../output/rustc_infer/src/traits/mod.Obligation";
import {PredicateTag,type Predicate} from "../output/rustc_trait_selection/src/traits/util.ty";
import type {ObligationCtxt,AscribeUserType,ParamEnvAnd} from "../output/rustc_trait_selection/src/traits/query/type_op/ascribe_user_type.operations";

interface Ctx {
    Ty:Ty;
    Clause:Clause;
    FnSig:FnSig;
    PolyFnSig:PolyFnSig;
    GenericArgs:readonly string[];
    QueryRegionConstraints:readonly string[];
    OpaqueTypeKey:object;
    Certainty:boolean;
    UserType:string;
}
class Ty{constructor(readonly name:string){}}
class Clause{constructor(readonly index:number){}}
class FnSig{constructor(readonly id:bigint){}}
class PolyFnSig{constructor(readonly names:string[]){}}
class Env{
    caller_bounds(){return this}
    trait_clauses(){return this}
    with_polarity(){return this}
    with_self_ty(){return this}
    iter(){return []}
}
class Pred{
    kind(){return {skip_binder:()=>({tag:PredicateTag.Ambiguous as const})}}
}
const env=new Env(),predicate=new Pred();
class Good<V>{readonly ok=true;constructor(readonly value:V){}}
class Bad{readonly ok=false;readonly error=NoSolution}
class Answer<V>{readonly ok=true;constructor(readonly value:V){}}
class Input<V>{constructor(readonly value:V,readonly param_env:Env){}}
class Normalize<V>{constructor(readonly value:Unnormalized<V>){}}
class ProvePredicate{constructor(readonly predicate:Pred){}}
class Ascription{constructor(readonly mir_ty:Ty,readonly user_ty:string){}}
class Ascribed{readonly ok=true;readonly value:[]=[]}
class Unnormalized<V>{
    constructor(readonly input:V){}
    skip_normalization(){state.log+="s";return this.input}
}
class Key<K>{
    readonly max_universe=0;
    readonly var_kinds:Handle<Ctx>[]=[];
    constructor(readonly value:K){}
}
function query<V>(value:V):CanonicalQueryInput<Ctx,ParamEnvAnd<Ctx,V>>{
    return {canonical:new Key(new Input(value,env)),typing_mode:[{}]};
}
function norm<V>(input:V){return query(new Normalize(new Unnormalized(input)))}
class Instantiation<K>{constructor(readonly value:K,readonly args:CanonicalVarValues<Ctx>){}}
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
type O=Obligation<Ctx,Predicate<Ctx>>;
class Normalized<V>{constructor(readonly value:V,readonly obligations:readonly O[]){}}
class At{
    constructor(readonly cause:ObligationCause<Ctx>){}
    query_normalize<V>(value:V){
        state.log+="n";
        if(state.fail)return new Bad();
        const obligation:O={predicate,cause:this.cause,param_env:env,recursion_depth:1};
        return new Good(new Normalized(value,[obligation]));
    }
}
class State implements InferCtxt<Ctx>{
    readonly tcx={as_lang_item(){return null}};
    log="";
    fail=false;
    instantiate_canonical<K>(span:bigint,key:Canonical<Ctx,K>){
        if(span!==0n||key.max_universe!==0)throw Error("canonical key");
        this.log+="i";
        return new Instantiation(key.value,{var_values:key.var_kinds});
    }
    clone_registered_type_outlives_constraints(){return []}
    at(cause:ObligationCause<Ctx>,param_env:Env){
        if(cause.span!==0n||param_env!==env)throw Error("normalize environment");
        this.log+="a";
        return new At(cause);
    }
}
const state=new State();
class Context implements ObligationCtxt<Ctx>{
    constructor(readonly infcx:State){}
    register_obligation(item:O){
        if(item.recursion_depth!==0||item.predicate!==predicate||item.cause.span!==0n||item.param_env!==env)
            throw Error("wrong predicate");
        state.log+="p";
    }
    register_obligations(items:readonly O[]){
        if(items.length!==1||items[0].predicate!==predicate||items[0].recursion_depth!==1)
            throw Error("normalized obligations");
        state.log+="o";
    }
    type_op_ascribe_user_type_with_span(ocx:ObligationCtxt<Ctx>,key:ParamEnvAnd<Ctx,AscribeUserType<Ctx>>,span:bigint){
        if(ocx!==this||span!==0n||key.param_env!==env)throw Error("wrong ascription");
        state.log+="t";
        const user=key.value;
        if(!(user instanceof Ascription))throw Error("ascription input");
        return user.mir_ty.name===user.user_ty?new Ascribed():new Bad();
    }
    make_canonicalized_query_response<V>(args:CanonicalVarValues<Ctx>,value:V){
        state.log+="r";
        return new Answer(new CanonicalResponse(args.var_values,new Stored(value)));
    }
}
class Builder extends InferCtxtBuilderExt<Ctx,Context>{
    readonly ObligationCtxt=class{
        static new(infcx:InferCtxt<Ctx>){
            if(!(infcx instanceof State))throw Error("foreign inference context");
            return new Context(infcx);
        }
    };
    build(_mode:Handle<Ctx>){return state}
}
class Queries{infer_ctxt(){return new Builder()}}
const tcx=new Queries(),p:Providers<Ctx>&{preserved:number}={preserved:42};
provide(p);
if(p.preserved!==42||state.log.length)throw Error("eager registration");
const ty=new Ty("蟹🦀"),clause=new Clause(42),sig=new FnSig(709n);
const a=p.type_op_normalize_ty!(tcx,norm(ty));
const b=p.type_op_normalize_clause!(tcx,norm(clause));
const c=p.type_op_normalize_fn_sig!(tcx,norm(sig));
const names=new PolyFnSig(["甲","β"]);
const d=p.type_op_normalize_poly_fn_sig!(tcx,norm(names));
if(!a.ok||!b.ok||!c.ok||!d.ok||!(a.value instanceof CanonicalResponse)||!(b.value instanceof CanonicalResponse)
    ||!(c.value instanceof CanonicalResponse)||!(d.value instanceof CanonicalResponse)
    ||!(a.value.value instanceof Stored)||!(b.value.value instanceof Stored)
    ||!(c.value.value instanceof Stored)||!(d.value.value instanceof Stored)
    ||a.value.value.value!==ty||b.value.value.value!==clause||c.value.value.value!==sig||d.value.value.value!==names)
    throw Error("normalization");
state.fail=true;
const bad=p.type_op_normalize_ty!(tcx,norm(new Ty("fail")));
if(bad.ok||bad.error!==NoSolution)throw Error("normalization failure");
const proof=p.type_op_prove_predicate!(tcx,query(new ProvePredicate(predicate)));
const ok=p.type_op_ascribe_user_type!(tcx,query(new Ascription(new Ty("🦀"),"🦀")));
const fail=p.type_op_ascribe_user_type!(tcx,query(new Ascription(new Ty("🦀"),"蟹")));
if(!proof.ok||!ok.ok||fail.ok||fail.error!==NoSolution||!(proof.value instanceof CanonicalResponse)
    ||!(ok.value instanceof CanonicalResponse)||!(proof.value.value instanceof Stored)||!(ok.value.value instanceof Stored)
    ||!Array.isArray(proof.value.value.value)||!Array.isArray(ok.value.value.value))
    throw Error("ascription or proof");
console.log(ty.name,state.log);
