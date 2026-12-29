import {Clause,ClauseCast} from "./trait-cast";
import {type Pull} from "../src/collections";
import {coroutine_hidden_types} from "../output/rustc_traits/src/coroutine_witnesses";
import {ty,make_query_region_constraints,type GenericArg,type Region,type DefId,type TyCtxt,type Ty,type Folder,type InferCtxt,type Saved,type Edge,type Origin,type TypeFoldable,type Universes,type ObligationCtxt} from "../output/rustc_traits/src/coroutine_witnesses.inputs";
import {BoundVarIndexKind,RegionKind} from "../output/rustc_type_ir/src/fold.regions";
import {DebruijnIndex} from "../output/rustc_type_ir/src/lib.binder";
import {Constraint,ConstraintKind} from "../output/rustc_infer/src/infer/region_constraints/mod.outlives";
import {VisibleForLeakCheck} from "../output/rustc_infer/src/infer/region_constraints/mod.outlives.inputs";
import {traceEvents} from "./trace-events";

interface Ctx{
    Category:string;
    ClauseKind:Clause;
    Predicate:string;
    Regions:Map<number,string>;
    Types:Map<number,string>;
    Consts:Map<number,string>;
}
type R=Region<Ctx>;
type F=Folder<Ctx>;
type T=Ty<Ctx>;
type O=ty.ArgOutlivesClause<Ctx>;
type Values=ty.CoroutineWitnessTypes<TyCtxt<Ctx>>;
type Bound=ty.Binder<Ctx,Values>;
const state={calls:"",replace:false,events:0};
const id={} as DefId;
class Arg{
    constructor(readonly name:string,readonly region:R|null){}
    as_region(){return this.region}
    has_infer(){return this.name==="?"}
}
class Lifetime{
    constructor(readonly name:string,readonly depth:DebruijnIndex|null=null){}
    as_var(){if(this.name!=="?")throw Error("not a variable");return 0}
    into():Arg{return new Arg(this.name,this)}
    kind(){
        if(this.depth!==null)return {tag:RegionKind.ReBound,index:BoundVarIndexKind.Bound,debruijn:this.depth} as const;
        if(this.name==="~")return {tag:RegionKind.ReErased,index:null,debruijn:null} as const;
        if(this.name==="?")return {tag:RegionKind.ReVar,index:null,debruijn:null} as const;
        return {tag:RegionKind.ReStatic,index:null,debruijn:null} as const;
    }
}
const erased=new Lifetime("~"),a=new Lifetime("甲"),b=new Lifetime("乙"),infer=new Lifetime("?");
const late=new Lifetime("L",DebruijnIndex.from_u32(0));
class Inner{
    constructor(readonly value:T){}
    skip_binder(){return this.value}
    super_fold_with(f:F){return new Inner(this.value.super_fold_with(f))}
}
class Item{
    constructor(readonly name:string,readonly regions:readonly R[],readonly nested:boolean=false){}
    has_regions(){return this.regions.length!==0}
    into(){return new Arg(this.name,null)}
    fold_with(f:F):T{
        if(f.cx()!==tcx)throw Error("lost interner");
        if(this.nested)return f.fold_binder<T>(new Inner(this)).skip_binder();
        return f.fold_ty(this);
    }
    super_fold_with(f:F):T{
        const output:R[]=[];
        for(const r of this.regions)output.push(f.fold_region(r));
        return new Item(this.name,output,this.nested);
    }
}
class NoRegions{
    has_regions(){return false}
    super_fold_with(_f:F){return this}
}
const simple=new Item("簡單🦀",[erased,erased]),nested=new Item("深",[late,erased],true),bad=new Item("略",[a]);
const normal=[{ty:simple,ignore_for_traits:false},{ty:bad,ignore_for_traits:true},{ty:nested,ignore_for_traits:false}];
class Inputs{fields:readonly Saved<Ctx>[]|null=normal}
const inputs=new Inputs();
class Outlives{
    constructor(readonly sup:GenericArg<Ctx>,readonly sub:R){}
    has_infer(){return this.sup.has_infer()||this.sub.into().has_infer()}
    into(){return new Bounds([this])}
}
class ClauseIter{
    private i=0;
    constructor(private readonly rows:readonly O[]){}
    next(){return this.rows.at(this.i++)??null}
}
class Bounds{
    constructor(readonly result:readonly O[]){}
    iter_outlives(){return new ClauseIter(this.result)}
}
class Eq{
    constructor(readonly first:R,readonly second:R){}
    into(){
        return new Bounds([new Outlives(this.first.into(),this.second),new Outlives(this.second.into(),this.first)])
    }
}
class Cause{
    constructor(readonly name:string){}
    to_constraint_category(){state.calls+=this.name;return this.name}
}
class TypedEdge extends Constraint<Ctx>{
    declare readonly sub:R;
    declare readonly sup:R;
    constructor(kind:ConstraintKind,sub:R,sup:R,visible:VisibleForLeakCheck){super(kind,sub,sup,visible)}
}
function edge(kind:ConstraintKind,sub:R,sup:R,name:string):readonly [Edge<Ctx>,Origin<Ctx>]{
    const c=new TypedEdge(kind,sub,sup,VisibleForLeakCheck.Yes);
    return [c,new Cause(name)];
}
const constraints=[
    edge(ConstraintKind.RegEqReg,b,a,"="),
    edge(ConstraintKind.RegSubReg,a,b,"<"),
    edge(ConstraintKind.VarSubReg,infer,b,"?"),
];
const typeConstraint={sup_type:simple,sub_region:a,origin:new Cause("T")};
const maps={regions:new Map([[1,"R"]]),types:new Map([[2,"T"]]),consts:new Map([[3,"C"]])};
const initial=new Outlives(b.into(),a);
class Placeholders{
    replace_bound_vars<V extends TypeFoldable<Ctx>>(cx:InferCtxt<Ctx>,u:Universes,v:V){
        if(cx!==infcx||u.length!==1||u[0]!==null)throw Error("initial universe");
        state.calls+="[";
        u.push(1);
        return {value:v,mapped_regions:maps.regions,mapped_types:maps.types,mapped_consts:maps.consts};
    }
    replace_placeholders<V extends TypeFoldable<Ctx>>(cx:InferCtxt<Ctx>,r:Ctx["Regions"],t:Ctx["Types"],c:Ctx["Consts"],u:Universes,v:V):V{
        if(cx!==infcx||u[1]!==1||r!==maps.regions||t!==maps.types||c!==maps.consts)throw Error("wrong maps");
        state.calls+="]";
        return v;
    }
}
const repl=new Placeholders();
const engine:ObligationCtxt<Ctx>={
    register_obligations(items){
        for(let o=items.next();o!==null;o=items.next()){
            if(o.cause.span!==0n||o.param_env!==env||o.recursion_depth!==0)throw Error("obligation inputs");
            state.calls+=o.predicate;
        }
    },
    evaluate_obligations_error_on_ambiguity(){state.calls+="!";return {}},
};
class Obligations{
    new(cx:InferCtxt<Ctx>){if(cx!==infcx)throw Error("ocx");return engine}
}
const cast=new ClauseCast<TyCtxt<Ctx>>(state);
const infcx:InferCtxt<Ctx>={
    has_escaping_bound_vars(){return state.replace},
    BoundVarReplacer:repl,
    PlaceholderReplacer:repl,
    ObligationCtxt:new Obligations(),
    take_registered_type_outlives_constraints(){state.calls+="t";return [typeConstraint]},
    take_registered_region_assumptions(){state.calls+="a";return [initial]},
    take_and_reset_region_constraints(){state.calls+="r";return {constraints,verifys:[]}},
    deeply_resolve_via_unification_table(items){
        if(items.length!==4||items[0].category!=="="||items[0].visible_for_leak_check!==VisibleForLeakCheck.Yes||
          items[3].visible_for_leak_check!==VisibleForLeakCheck.Unreachable)throw Error("category or leak check");
        state.calls+="d";
        return items;
    },
};
class Binder{
    constructor(readonly value:Values,readonly vars:readonly ty.BoundVariableKind[]){}
    skip_binder(){return this.value}
    bound_vars(){return this.vars}
}
class Early{
    constructor(readonly binder:Bound){}
    skip_binder(){return this.binder}
}
const opts={higher_ranked_assumptions:false},env={caller_bounds(){return {}}};
const builder={build(mode:ty.Typeck){
    if(mode.tag!=="Typeck"||mode.defining_opaque_types_and_generators.length)throw Error("mode");
    state.calls+="i";
    return infcx;
}};
function named(x:GenericArg<Ctx>){
    if(!(x instanceof Arg))throw Error("unknown generic argument");
    return x.name;
}
const tcx:TyCtxt<Ctx>={
    Region:erased,Ty:simple,Const:new NoRegions(),Clauses:new NoRegions(),
    sess:{opts:{unstable_opts:opts}},
    lifetimes:{re_erased:erased},
    infer_ctxt(){return builder},
    param_env(def){if(def!==id)throw Error("param_env");return env},
    mir_coroutine_witnesses(def){
        if(def!==id)throw Error("def_id");
        return inputs.fields===null?null:{field_tys:inputs.fields};
    },
    mk_type_list_from_iter(items){
        const types:T[]=[];
        for(let t=items.next();t!==null;t=items.next())types.push(t);
        return types;
    },
    mk_outlives_from_iter(items){state.calls+="o";return consume(items)},
    intern_bound_region(depth,r){
        if(r.kind!==ty.BoundRegionKind.Anon)throw Error("region");
        return new Lifetime("R"+r.var,depth);
    },
    mk_bound_variable_kinds(vars){return vars},
    EarlyBinder:{bind(cx,value){if(cx!==tcx)throw Error("early");return new Early(value)}},
    Binder:{bind_with_vars(value,kinds){return new Binder(value,kinds)}},
    ClauseKind:{WellFormed(arg){return new Clause(named(arg))}},
    from_clause:cast,
    OutlivesClause(sup,sub){return new Outlives(sup,sub)},
    RegionEqPredicate(sub,sup){return new Eq(sub,sup)},
};

cast.context=tcx;
function consume<V extends {}>(items:Pull<V>){
    const out:V[]=[];
    for(let value=items.next();value!==null;value=items.next())out.push(value);
    return out;
}
function bound(f:typeof coroutine_hidden_types<Ctx>=coroutine_hidden_types){
    state.calls="";
    return f(tcx,id).skip_binder();
}
function describe(v:Bound){
    let result="";
    for(const t of v.skip_binder().types){
        if(!(t instanceof Item))throw Error("not a type");
        result+=t.name;
        for(const r of t.regions){
            if(!(r instanceof Lifetime)||r.depth===null)throw Error("not bound");
            result+=r.name+"."+r.depth.i;
        }
    }
    return result;
}
function display(items:readonly O[]){
    let text="";
    for(const item of items){
        if(!(item instanceof Outlives))throw Error("invalid clause");
        text+=named(item.sup)+":"+named(item.sub.into())+" ";
    }
    return text.trim();
}
const {events,off}=traceEvents();
inputs.fields=null;
const empty=bound();
if(empty.bound_vars().length||empty.skip_binder().types.length)throw Error("missing layout");
inputs.fields=normal;
const baseline=bound(),names=describe(baseline);
if(baseline.bound_vars().length!==3||names!=="簡單🦀R0.0R1.0深L.0R2.1"||state.calls!==""||baseline.skip_binder().assumptions.length)throw Error(names);
opts.higher_ranked_assumptions=true;
state.replace=true;
const enabled=bound();
const text=display(enabled.skip_binder().assumptions);
if(String(state.calls)!=="i[u簡單🦀u深!tar=<?Tdo]"||text!=="乙:甲 甲:乙 乙:甲 簡單🦀:甲")throw Error(state.calls+" "+text);
state.replace=false;
if(describe(bound())!==names||String(state.calls)!=="iu簡單🦀u深!tar=<?Tdo")throw Error("extra replacement "+state.calls);
inputs.fields=[{ty:bad,ignore_for_traits:false}];
let rejected=false;
try{bound()}catch(e){rejected=String(e).includes("erased")}
if(!rejected)throw Error("accepted static lifetime");
let verifys=false;
try{make_query_region_constraints([],{constraints:[],verifys:[{}]},[],null,tcx)}
catch(e){verifys=String(e).includes("verifys")}
if(!verifys)throw Error("pending verification");
off();
for(const e of events)if(e.fields&&"constraints" in e.fields&&e.fields.constraints==="?")state.events++;
if(state.events!==2)throw Error("lost trace");
console.log(names,text,state.events);
export type {Ctx};
export function testWitness(f:typeof coroutine_hidden_types<Ctx>){
    inputs.fields=normal;
    opts.higher_ranked_assumptions=false;
    const result=bound(f);
    if(describe(result)!==names||result.skip_binder().assumptions.length)throw Error("wrong layout provider");
    return result.bound_vars().length;
}
