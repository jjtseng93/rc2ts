import {find_anon_type} from "../output/rustc_trait_selection/src/error_reporting/infer/nice_region_error/find_anon_type";
import {rbv,type DefId,type LocalDefId,type Resolution,type TyCtxt} from "../output/rustc_trait_selection/src/error_reporting/infer/nice_region_error/find_anon_type.api";
import {TyKind,ControlFlow,type TypeNode,type Ty,type Visitor,type Lifetime,type Walk,type HirId,type FnDecl,type PolyTraitRef} from "../output/rustc_hir/src/intravisit.walk";
import {DebruijnIndex} from "../output/rustc_type_ir/src/lib.binder";
import {newtype_index} from "../src/collections";
import type {Span} from "../output/rustc_hir/src/intravisit.walk";
import type {DefIndex,CrateNum} from "../output/rustc_trait_selection/src/error_reporting/infer/nice_region_error/find_anon_type.api";
const span={} as Span;
const first={kind(){return {}}};
const index=newtype_index<DefIndex>(0xffff_ff00);
class Key implements LocalDefId,DefId{
    hits=0;
    index=index.new(1);
    krate=newtype_index<CrateNum>(0xffff_ff00).ZERO;
    local_def_index=this.index;
    to_def_id(){this.hits++;return this}
}
import {traceEvents} from "./trace-events";

const {ResolvedArg}=rbv;
function hirId(){return {} as HirId}
class Node implements TypeNode{
    readonly hir_id=hirId();
    readonly span=span;
    constructor(readonly kind:TypeNode["kind"]){}
    as_unambig_ty(){return this}
    private typed():this is this&Ty{return this.kind.tag!==TyKind.Infer}
    try_as_ambig_ty(){return this.typed()?this:null}
}
function kind<K extends TyKind,T,L,S,F,B,P>(tag:K,ty:T,lifetime:L,tuple_element_types:S,function_declaration:F,bounds:B,qpath:P){
    return {tag,ty,lifetime,tuple_element_types,function_declaration,bounds,qpath};
}
const empty=new Node(kind(TyKind.Never,null,null,null,null,null,null));
const inferred=new Node(kind(TyKind.Infer,null,null,null,null,null,null));
class Path{
    constructor(readonly types:readonly TypeNode[],readonly lifetimes:readonly Lifetime[]){}
}
class Bound implements PolyTraitRef{
    readonly bound_generic_params=[];
    constructor(readonly trait_ref:Path){}
}
class Walks implements Walk{
    visits=0;
    bounds=0;
    walk_qpath<T extends {}>(v:Visitor<T>,qpath:object):ControlFlow<T>{
        if(!(qpath instanceof Path))throw Error("unexpected path");
        this.visits++;
        for(const lifetime of qpath.lifetimes){
            const next=v.visit_lifetime(lifetime);
            if(next!==undefined)return next;
        }
        for(const ty of qpath.types){
            const next=v.visit_ty_unambig(ty);
            if(next!==undefined)return next;
        }
        return ControlFlow.Continue();
    }
    walk_fn_decl<T extends {}>(v:Visitor<T>,decl:FnDecl):ControlFlow<T>{
        for(const ty of decl.inputs){
            const next=v.visit_ty_unambig(ty);
            if(next!==undefined)return next;
        }
        return ControlFlow.Continue();
    }
    walk_poly_trait_ref<T extends {}>(v:Visitor<T>,bound:PolyTraitRef):ControlFlow<T>{
        this.bounds++;
        if(!(bound instanceof Bound))throw Error("unexpected bound");
        return this.walk_qpath(v,bound.trait_ref);
    }
    walk_generic_param():never{throw Error("unexpected generics")}
    walk_unambig_const_arg():never{throw Error("unexpected const")}
    walk_ty_pat():never{throw Error("unexpected pattern")}
    walk_param_bound():never{throw Error("unexpected bound")}
    walk_opaque_ty():never{throw Error("unexpected opaque")}
}
export class Search implements TyCtxt<never>{
    intravisit=new Walks();
    resolution=new Map<HirId,Resolution>();
    scope=new Key();
    proper=true;
    available=true;
    requests=0;
    lookups=0;
    inputs:TypeNode[]=[];
    readonly sig={decl:{inputs:this.inputs,output:{span(){return span}}},header:{is_async(){return false}}};
    is_suitable_region(scope:LocalDefId){
        if(scope!==this.scope)throw Error("scope");
        return this.proper?{scope:this.scope,region_def_id:this.scope,is_impl_item:false}:null;
    }
    hir_node_by_def_id(scope:LocalDefId){
        this.requests++;
        if(scope!==this.scope)throw Error("incorrect owner");
        return this;
    }
    fn_sig(){return this.available?this.sig:null}
    named_bound_var(id:HirId){this.lookups++;return this.resolution.get(id)??null}
    lifetime(value:Resolution|null):Lifetime{
        const hir_id=hirId();
        if(value)this.resolution.set(hir_id,value);
        return {hir_id,ident:{name:{}}};
    }
    find(items:TypeNode[]){
        this.inputs.length=0;
        for(const i of items)this.inputs.push(i);
        const before=this.lookups;
        const answer=find_anon_type(this,this.scope,first);
        if(answer&&answer[1]!==this.sig)throw Error("returned another function signature");
        return {value:answer?.[0]??null,lookups:this.lookups-before};
    }
}
function ref(lifetime:Lifetime,ty:TypeNode=empty){
    return new Node(kind(TyKind.Ref,ty,lifetime,null,null,null,null));
}
function path(lifetimes:Lifetime[],types:TypeNode[]=[]){
    return new Node(kind(TyKind.Path,null,null,null,null,null,new Path(types,lifetimes)));
}
function resolved<K extends rbv.ResolvedArg,I,D>(tag:K,id:I,debruijn_index:D){
    return {tag,id,debruijn_index};
}
const cx=new Search(),id=new Key();
function late(depth:number){
    return cx.lifetime(resolved(ResolvedArg.LateBound,id,DebruijnIndex.from_u32(depth)));
}
const early=cx.lifetime(resolved(ResolvedArg.EarlyBound,id,null));
const direct=ref(early),outer=ref(late(0)),deep=ref(late(1));
const {events,off}=traceEvents();
cx.proper=false;
if(cx.find([direct]).value||cx.requests)throw Error("invalid scope");
cx.proper=true;cx.available=false;
if(cx.find([direct]).value||cx.lookups)throw Error("missing signature");
cx.available=true;
const firstHit=cx.find([inferred,empty,direct,outer]);
if(firstHit.value!==direct||firstHit.lookups!==1)throw Error("first result");
if(cx.find([deep]).value!==null)throw Error("unexpected depth");
const hidden=new Node(kind(TyKind.FnPtr,null,null,null,{generic_params:[],decl:{inputs:[deep]}},null,null));
const before=id.hits;
if(cx.find([hidden,outer]).value!==outer||id.hits!==before+2)throw Error("binder restore or early escape");
const bound=new Node(kind(TyKind.TraitObject,null,early,null,null,[new Bound(new Path([],[early]))],null));
if(cx.find([bound]).value||cx.intravisit.bounds!==2)throw Error("double trait walk");
const wrong=new Key();
wrong.index=index.new(2);
const mismatch=cx.lifetime(resolved(ResolvedArg.EarlyBound,wrong,null));
const misses=[cx.lifetime(null),cx.lifetime(resolved(ResolvedArg.Error,null,null)),cx.lifetime(resolved(ResolvedArg.StaticLifetime,null,null)),cx.lifetime(resolved(ResolvedArg.Free,null,null)),mismatch];
for(const lifetime of misses)if(cx.find([ref(lifetime)]).value)throw Error("spurious match");
const nested=path([early],[direct]);
if(cx.find([nested]).value!==direct)throw Error("nested reference must win");
const immediate=path([mismatch,early],[deep]);
if(cx.find([immediate]).value!==immediate)throw Error("direct lifetime not found");
const wrongDepth=path([late(1)],[deep]);
if(cx.find([wrongDepth]).value)throw Error("nested or late argument leaked");
const correct=path([...misses,late(0)]);
if(cx.find([correct]).value!==correct)throw Error("path late argument");
const tuple=new Node(kind(TyKind.Tup,null,null,[empty,outer,direct],null,null,null));
if(cx.find([tuple]).value!==outer)throw Error("tuple order");
off();
let skip=0,earlyEvents=0,depths=0;
for(const e of events){
    if(e.pattern.includes("corresponding to a struct"))skip++;
    if(e.pattern.includes("EarlyBound"))earlyEvents++;
    if(e.pattern.includes("LateBound depth"))depths++;
}
if(!skip||!earlyEvents||!depths)throw Error("missing trace");
console.log("巢狀🦀",skip,earlyEvents,depths,id.hits);
