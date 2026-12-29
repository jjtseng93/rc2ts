import {provide} from "../output/rustc_traits/src/dropck_outlives";
import type {DefId} from "types/rustc_span/def_id";
import type {Providers} from "../output/rustc_middle/src/queries.dropck";
import type {DropckConstraint} from "../output/rustc_middle/src/traits/query.dropck";
import type {CanonicalDropckOutlivesGoal,DropckOutlives} from "../output/rustc_middle/src/traits/query.dropck.goal";
import type {AdtDef,TyCtxt} from "../output/rustc_middle/src/ty/mod.dropck";
import type {ParamEnvAnd} from "../output/rustc_middle/src/ty/mod.goals";
import type {Canonical,CanonicalVarValues,Handle} from "../output/rustc_middle/src/infer/canonical.goals";
import {InferCtxtBuilderExt} from "../output/rustc_trait_selection/src/infer.goals";
import type {InferCtxt} from "../output/rustc_infer/src/infer/mod.goals";
import type {ObligationCtxt} from "../output/rustc_trait_selection/src/traits/query/dropck_outlives.provider";
import {NoSolution} from "../output/rustc_type_ir/src/solve/mod.NoSolution";

interface Ctx{
    Ty:Type;
    ParamEnv:string;
    GenericArg:Type;
    GenericArgs:Type[];
    TypeOutlivesConstraint:string;
    QueryRegionConstraints:number[];
    Certainty:boolean;
    TypingEnv:string;
    OpaqueTypeKey:string;
}
interface Item extends DefId{}
class Item{constructor(readonly index:number){}}
class Type{
    constructor(readonly id:number){}
    instantiate_identity(){return this;}
    skip_norm_wip(){return this;}
}
const first=new Type(1),second=new Type(2),last=new Type(3);
const owner=new Item(8);
class Def{
    constructor(readonly kind:string){}
    is_manually_drop(){return this.kind==="manual"}
    is_phantom_data(){return this.kind==="phantom"}
    all_fields(){return [{did:new Item(0)},{did:new Item(1)},{did:new Item(0)}];}
}
class Query{
    constructor(readonly value:ParamEnvAnd<Ctx,DropckOutlives<Ctx>>){}
    readonly var_kinds:Handle<Ctx>[]=[];
    readonly max_universe=0;
}
class State implements InferCtxt<Ctx>{
    seen=0;
    instantiate_canonical<K>(span:bigint,key:Canonical<Ctx,K>){
        if(span!==0n||key.max_universe!==0)throw Error("unexpected universe");
        return {value:key.value,args:{var_values:key.var_kinds}};
    }
    clone_registered_type_outlives_constraints(){return [];}
}
class Stored<V>{
    readonly var_values:Type[]=[];
    readonly region_constraints:number[]=[];
    readonly certainty=true;
    readonly opaque_types:[]=[];
    constructor(readonly value:V){}
}
class CanonicalResponse<V>{
    readonly max_universe=0;
    constructor(readonly var_kinds:readonly Handle<Ctx>[],readonly value:Stored<V>){}
}
class Canonicalized<V>{readonly ok=true;constructor(readonly value:CanonicalResponse<V>){}}
class Context implements ObligationCtxt<Ctx>{
    constructor(readonly infcx:State){}
    compute_dropck_outlives_with_errors(cx:ObligationCtxt<Ctx>,key:ParamEnvAnd<Ctx,DropckOutlives<Ctx>>,span:bigint){
        if(cx!==this||span!==0n||key.param_env!=="env")throw Error("bad input");
        if(key.value.dropped_ty===last)return {ok:false as const,error:[new Error("solver")]};
        return {ok:true as const,value:{kinds:[key.value.dropped_ty],overflows:[]}};
    }
    make_canonicalized_query_response<V>(args:CanonicalVarValues<Ctx>,value:V){
        this.infcx.seen++;
        return new Canonicalized(new CanonicalResponse(args.var_values,new Stored(value)));
    }
}
class Builder extends InferCtxtBuilderExt<Ctx,Context>{
    constructor(readonly state:State){super()}
    readonly ObligationCtxt=class{
        static new(cx:InferCtxt<Ctx>){
            if(!(cx instanceof State))throw Error("foreign solver");
            return new Context(cx);
        }
    };
    build(_mode:Handle<Ctx>){return this.state;}
}
class Args{
    constructor(readonly arity:number){}
    len(){return this.arity;}
    type_at(i:number){if(i!==0)throw Error("wrong argument");return first;}
}
class Compiler implements TyCtxt<Ctx>{
    readonly state=new State();
    readonly arena=this;
    readonly ty={TypingEnv:class{
        static non_body_analysis(tcx:TyCtxt<Ctx>,id:DefId){
            if(id!==owner||!(tcx instanceof Compiler))throw Error("wrong typing environment");
            return "analysis";
        }
    }};
    readonly GenericArgs=class{
        static identity_for_item(tcx:TyCtxt<Ctx>,id:DefId){
            if(!(tcx instanceof Compiler)||tcx.current.kind!=="phantom"||id!==owner)throw Error("wrong generic arguments");
            return new Args(tcx.arity);
        }
    };
    current=new Def("struct");
    order="";
    arity=1;
    count=0;
    infer_ctxt(){return new Builder(this.state);}
    alloc(r:DropckConstraint<Ctx>){this.count++;return r;}
    adt_def(id:DefId){if(id!==owner)throw Error("wrong item");return this.current;}
    def_span(id:DefId){if(id!==owner)throw Error("wrong span");return 41n;}
    type_of(id:DefId){
        if(!(id instanceof Item))throw Error("wrong field");
        return id.index===0?first:second;
    }
    readonly dtorck_constraint_for_ty_inner=(tcx:TyCtxt<Ctx>,env:string,span:bigint,depth:number,ty:Type,result:DropckConstraint<Ctx>)=>{
        if(tcx!==this||env!=="analysis"||span!==41n||depth!==0)throw Error("wrong constraints");
        this.order+=ty.id;
        result.dtorck_types.push(ty);
        result.outlives.push(ty);
        result.overflows.push(ty);
    };
    destructor_constraints(def:AdtDef){
        if(this.current!==def||this.order!=="121")throw Error("missing fields");
        return [second,last,first,last];
    }
}

export function run(){
    const providers:Providers<Ctx>={},cx=new Compiler();
    provide(providers);
    const query=providers.dropck_outlives!,adt=providers.adt_dtorck_constraint!;
    function input(ty:Type):CanonicalDropckOutlivesGoal<Ctx>{
        return {canonical:new Query({param_env:"env",value:{dropped_ty:ty}}),typing_mode:[{}]};
    }
    const success=query(cx,input(first));
    const failure=query(cx,input(last));
    if(!success.ok||!(success.value instanceof CanonicalResponse)||success.value.value.value.kinds[0]!==first||failure.ok||failure.error!==NoSolution||cx.state.seen!==1)
        throw Error("canonical result");
    const a=adt(cx,owner);
    cx.current=new Def("phantom");
    const b=adt(cx,owner);
    if(b.dtorck_types.iter()[0]!==first||b.overflows.iter().length||b.outlives.iter().length||cx.count!==2)throw Error("phantom");
    cx.current=new Def("manual");
    let error="";
    try{adt(cx,owner)}catch(e){error=String(e)}
    if(!error.includes("ManuallyDrop"))throw Error("missing bug");
    cx.current=new Def("phantom");
    cx.arity=2;
    let rejected=false;
    try{adt(cx,owner)}catch{rejected=true;}
    if(!rejected||cx.count!==2||cx.order!=="121")throw Error("wrong arity");
    return [a.outlives.iter().map(x=>x.id),a.dtorck_types.iter().map(x=>x.id),a.overflows.iter().map(x=>x.id)];
}
console.log(JSON.stringify(run()));
