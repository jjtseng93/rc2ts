import {provide} from "../output/rustc_traits/src/normalize_projection_ty";
import type {Providers} from "../output/rustc_middle/src/queries.aliases";
import type {ty,Inference,ObligationCtxt,PredicateObligation,SelectionContext,ScrubbedTraitError,TyCtxt} from "../output/rustc_middle/src/traits/query.aliases";
import {NoSolution} from "../output/rustc_type_ir/src/solve/mod.NoSolution";
import {InferCtxtBuilderExt} from "../output/rustc_trait_selection/src/infer.goals";
import type {InferCtxt} from "../output/rustc_infer/src/infer/mod.goals";
import type {Handle,Canonical,CanonicalVarValues} from "../output/rustc_middle/src/infer/canonical.goals";
import type {ObligationCause} from "../output/rustc_middle/src/traits/mod.cause";
import {SliceIter} from "../src/collections";
import {ArrayIter,type ExactSizeIterator} from "../src/compat";
import {onTrace} from "../src/flow";

interface Ctx {
    DefId:number;
    GenericArgs:readonly string[];
    Predicate:string;
    Clause:string;
    ClauseKind:Kind;
    Ty:string;
    Const:bigint;
    QueryRegionConstraints:readonly string[];
    OpaqueTypeKey:object;
    Certainty:boolean;
}
class Env{caller_bounds(){return {}}}
const env=new Env();
type O=PredicateObligation<Ctx>;
class Kind{constructor(readonly ct:bigint,readonly expected:string){}}
class Term{
    constructor(readonly name:string,readonly ct:bigint|null){}
    as_const(){return this.ct}
    into(){return this}
}
class RawClause{
    constructor(readonly inner:string){}
    skip_norm_wip(){return this.inner}
}
class RawType{
    constructor(readonly name:string){}
    skip_norm_wip(){return this.name}
}
class RawTerm{
    constructor(readonly term:Term){}
    skip_norm_wip(){return this.term}
}
const value=new Term("值",0n),type=new Term("型別🦀",null);
const args=["借用"];
class Alias{
    readonly args=args;
    constructor(readonly isTy:boolean){}
    get kind(){return this}
    is_type(){return this.isTy}
    expect_free_def_id(){return this.isTy?5:6}
    expect_ct(){
        if(this.isTy)throw Error("expected a const");
        return this;
    }
    type_of(cx:TyCtxt<Ctx>){
        if(cx!==tcx)throw Error("missing context");
        return new RawType("usize");
    }
}
class Binder{
    constructor(readonly term:Term){}
    instantiate(cx:TyCtxt<Ctx>,a:readonly string[]){
        if(cx!==tcx||a!==args)throw Error("incorrect instantiation");
        return new RawTerm(this.term);
    }
}
class Clauses{
    instantiate_own(cx:TyCtxt<Ctx>,a:readonly string[]){
        if(cx!==tcx||a!==args)throw Error("incorrect clauses");
        return new ArrayIter<readonly [RawClause,bigint]>([[new RawClause("甲"),2n],[new RawClause("乙"),8n]]);
    }
}
class Key<K>{readonly max_universe=0;readonly var_kinds:Handle<Ctx>[]=[];constructor(readonly value:K){}}
class Input{readonly param_env=env;constructor(readonly value:Alias){}}
class Query{
    readonly typing_mode:[Handle<Ctx>]=[{}];
    constructor(readonly canonical:Key<Input>){}
}
const typeKey=new Query(new Key(new Input(new Alias(true))));
const constKey=new Query(new Key(new Input(new Alias(false))));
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
class Answer<V>{readonly ok=true;constructor(readonly value:V){}}
class Errors{
    constructor(readonly items:ScrubbedTraitError<Ctx>[]){}
    no_errors(){return this.items.length===0}
    as_slice(){return this.items}
}
class Selection{
    constructor(readonly infcx:Inference<Ctx>){}
    static new(infcx:Inference<Ctx>){return new Selection(infcx)}
}
const overflow=Error("cycle");
class State implements Inference<Ctx>{
    registered:O[]=[];
    errors=new Errors([]);
    calls="";
    next=false;
    readonly SelectionContext=Selection;
    instantiate_canonical<K>(span:bigint,key:Canonical<Ctx,K>){
        if(span!==0n||key.max_universe!==0)throw Error("canonical key");
        this.calls+="i";
        return new Instantiation(key.value,{var_values:key.var_kinds});
    }
    clone_registered_type_outlives_constraints(){return []}
    next_trait_solver(){return this.next}
    err_ctxt(){return this}
    report_overflow_obligation_cycle(cycle:readonly O[]):never{
        if(cycle!==this.registered)throw Error("wrong overflow cycle");
        this.calls+="!";
        throw overflow;
    }
}
const state=new State();
function requireProjection(sel:SelectionContext<Ctx>,param:Env,cause:ObligationCause<Ctx>,depth:number,items:O[]){
    if(sel.infcx!==state||param!==env||!Object.is(cause.span,0n)||depth!==0||items.length)throw Error("projection context");
    items.push({cause,param_env:param,predicate:"projection",recursion_depth:1});
}
class Traits{
    normalize_projection_term(sel:SelectionContext<Ctx>,param:Env,goal:ty.AliasTerm<Ctx>,cause:ObligationCause<Ctx>,depth:number,items:O[]){
        requireProjection(sel,param,cause,depth,items);
        state.calls+="p";
        return goal.kind.is_type()?type:value;
    }
    normalize_inherent_projection(sel:SelectionContext<Ctx>,param:Env,goal:ty.AliasTerm<Ctx>,cause:ObligationCause<Ctx>,depth:number,items:O[]){
        requireProjection(sel,param,cause,depth,items);
        state.calls+="h";
        return goal.kind.is_type()?type:value;
    }
}
class Context implements ObligationCtxt<Ctx>{
    readonly traits=new Traits();
    constructor(readonly infcx:State){}
    register_obligations(iter:SliceIter<O>|ExactSizeIterator<O>){
        state.calls+="o";
        if(iter instanceof SliceIter){
            for(let item=iter.next();item!==null;item=iter.next())this.add(item);
        }else{
            // The clause mapping must remain lazy until registration.
            if(iter.len()!==2)throw Error("expected two clauses");
            while(iter.len()){
                const item=iter.next();
                if(item===null)throw Error("short clause iterator");
                this.add(item);
            }
        }
    }
    add(item:O){
        if(item.param_env!==env)throw Error("wrong environment");
        state.registered.push(item);
    }
    try_evaluate_obligations(){state.calls+="e";return state.errors}
    make_canonicalized_query_response<V>(args:CanonicalVarValues<Ctx>,value:V){
        state.calls+="r";
        return new Answer(new CanonicalResponse(args.var_values,new Stored(value)));
    }
}
class Builder extends InferCtxtBuilderExt<Ctx,Context>{
    readonly ObligationCtxt=class{
        static new(infcx:InferCtxt<Ctx>){
            if(!(infcx instanceof State))throw Error("foreign context");
            return new Context(infcx);
        }
    };
    build(_mode:Handle<Ctx>){return state}
}
class Database implements TyCtxt<Ctx>{
    readonly sess={opts:{actually_rustdoc:false}};
    readonly ty={ClauseKind:{ConstArgHasType(ct:bigint,expected:string){return new Kind(ct,expected)}}};
    readonly from_kind={upcast_from(input:Kind|string,cx:TyCtxt<Ctx>){
        if(cx!==tcx)throw Error("wrong interner");
        if(typeof input==="string"){state.calls+="c";return input}
        if(!(input instanceof Kind)||!Object.is(input.ct,0n)||input.expected!=="usize")throw Error("wrong ConstArgHasType");
        return "const";
    }};
    readonly from_clause=this.from_kind;
    readonly traits={project:{const_of_item_or_delayed_bug(cx:TyCtxt<Ctx>,id:number){
        if(cx!==tcx||id!==6)throw Error("wrong const alias");
        return new Binder(value);
    }}};
    type_of(id:number){if(id!==5)throw Error("wrong type alias");return new Binder(type)}
    clauses_of(id:number){if(id!==5&&id!==6)throw Error("invalid def id");return new Clauses()}
    infer_ctxt(){return new Builder()}
}
const tcx=new Database(),p:Providers<Ctx>={};
provide(p);
let events=0;
const off=onTrace(()=>{events++});
const x=p.normalize_canonicalized_projection!(tcx,typeKey);
const y=p.normalize_canonicalized_inherent_projection!(tcx,constKey);
const f=p.normalize_canonicalized_free_alias!(tcx,typeKey);
const g=p.normalize_canonicalized_free_alias!(tcx,constKey);
if(!x.ok||!y.ok||!f.ok||!g.ok||!(x.value instanceof CanonicalResponse)||!(y.value instanceof CanonicalResponse)
    ||!(f.value instanceof CanonicalResponse)||!(g.value instanceof CanonicalResponse)
    ||x.value.value.value.normalized_term!==type||y.value.value.value.normalized_term!==value
    ||f.value.value.value.normalized_term!==type||g.value.value.value.normalized_term!==value)throw Error("normalization");
const items=state.registered;
if(items.length!==7||!Object.is(items[2].cause.span,2n)||!Object.is(items[3].cause.span,8n)||!Object.is(items[6].cause.span,0n)||items[6].recursion_depth!==0
    ||items[2].predicate!=="甲"||items[3].predicate!=="乙"||items[6].predicate!=="const")throw Error("obligation order");
state.errors=new Errors([{tag:"Ambiguity"},{tag:"TrueError"}]);
const bad=p.normalize_canonicalized_projection!(tcx,typeKey);
state.errors=new Errors([{tag:"Cycle",data:items}]);
tcx.sess.opts.actually_rustdoc=true;
const doc=p.normalize_canonicalized_projection!(tcx,typeKey);
tcx.sess.opts.actually_rustdoc=false;
if(bad.ok||doc.ok||bad.error!==NoSolution||doc.error!==NoSolution)throw Error("no solution");
let cycle=false;
try{p.normalize_canonicalized_projection!(tcx,typeKey)}catch(e){cycle=e===overflow}
off();
if(!cycle||events!==7)throw Error("missing event or cycle diagnostic");
console.log(type.name,state.calls,events);
