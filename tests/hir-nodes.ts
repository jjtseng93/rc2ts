import {TyKind,ControlFlow,type TypeNode,type Ty,type Visitor,type Lifetime,type Walk,type HirId,type FnDecl,type TraitId,type TraitSpan,type PolyTraitRef} from "../output/rustc_hir/src/intravisit.walk";
import type {rbv} from "../output/rustc_trait_selection/src/error_reporting/infer/nice_region_error/find_anon_type.api";
import type {Span} from "../output/rustc_hir/src/intravisit.walk";
export const span={} as Span;
import {ItemLocalId} from "../src/hir-id";
import {CRATE_OWNER_ID} from "../output/rustc_hir_id/src/lib.partial";
let next=0;
export function hirId():HirId{return {owner:CRATE_OWNER_ID,local_id:new ItemLocalId(++next)}}
export class Node implements TypeNode{
    readonly hir_id=hirId();
    span=span;
    constructor(readonly kind:TypeNode["kind"]){}
    as_unambig_ty(){return this}
    private typed():this is this&Ty{return this.kind.tag!==TyKind.Infer}
    try_as_ambig_ty(){return this.typed()?this:null}
}
export function kind<K extends TyKind,T,L,S,F,B,P>(tag:K,ty:T,lifetime:L,tuple_element_types:S,function_declaration:F,bounds:B,qpath:P){
    return {tag,ty,lifetime,tuple_element_types,function_declaration,bounds,qpath};
}
export const empty=new Node(kind(TyKind.Never,null,null,null,null,null,null));
export class Path{
    constructor(readonly types:readonly TypeNode[],readonly lifetimes:readonly Lifetime[],readonly def_id:TraitId|null=null){}
    trait_def_id(){return this.def_id}
}
export function traitSpan(hi:Span){return {shrink_to_hi(){return hi}} as TraitSpan}
const defaultSpan=traitSpan(span);
export class Bound implements PolyTraitRef{
    readonly bound_generic_params=[];
    constructor(readonly trait_ref:Path,readonly span:TraitSpan=defaultSpan){}
}
export class Walks implements Walk{
    visits=0;
    bounds=0;
    walk_qpath<T extends {}|null>(v:Visitor<T>,qpath:object):ControlFlow<T>{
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
    walk_fn_decl<T extends {}|null>(v:Visitor<T>,decl:FnDecl):ControlFlow<T>{
        for(const ty of decl.inputs){
            const next=v.visit_ty_unambig(ty);
            if(next!==undefined)return next;
        }
        return ControlFlow.Continue();
    }
    walk_poly_trait_ref<T extends {}|null>(v:Visitor<T>,bound:PolyTraitRef):ControlFlow<T>{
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
export function ref(lifetime:Lifetime,ty:TypeNode=empty){
    return new Node(kind(TyKind.Ref,ty,lifetime,null,null,null,null));
}
export function path(lifetimes:Lifetime[],types:TypeNode[]=[]){
    return new Node(kind(TyKind.Path,null,null,null,null,null,new Path(types,lifetimes)));
}
export function resolved<K extends rbv.ResolvedArg,I,D>(tag:K,id:I,debruijn_index:D){
    return {tag,id,debruijn_index};
}
