import {try_report_named_anon_conflict as named} from "../output/rustc_trait_selection/src/error_reporting/infer/nice_region_error/named_anon_conflict";
import {type ExplicitLifetimeRequired,type NiceRegionError,type Diag,ty} from "../output/rustc_trait_selection/src/error_reporting/infer/nice_region_error/named_anon_conflict.api";
import {type DefId,type Region,type Ty,type Ident,type Span,Kind as K,RegionKind,ty as param} from "../output/rustc_trait_selection/src/error_reporting/infer/nice_region_error/util.api";
import {rbv} from "../output/rustc_trait_selection/src/error_reporting/infer/nice_region_error/find_anon_type.api";
import type {HirId} from "../output/rustc_hir/src/intravisit.walk";
import {traceEvents} from "./trace-events";
import {Walks,ref,resolved,hirId} from "./hir-nodes";
import {Ctx,Term,Key,key,span,R as Lifetime} from "./region-params-aot";
export const early=new Lifetime(K.Early({index:0,name:"'甲🦀"}),"'甲🦀");
export const anon=new Lifetime(K.Late({scope:key,kind:param.LateParamRegionKind.Anon(0)}),"");
export const other=new Lifetime(K.Late({scope:key,kind:param.LateParamRegionKind.Anon(1)}),"");
export const eternal=new Lifetime(K.Other(RegionKind.ReStatic),"'static");
export const ident={} as Ident;
import type {Failure,LifetimeMismatch,ErrorGuaranteed} from "../output/rustc_trait_selection/src/error_reporting/infer/nice_region_error/different_lifetimes.api";
export const guaranteed={} as ErrorGuaranteed;
class ErrorSink implements Diag<never>{
    report:LifetimeMismatch<never>|null=null;
    emit_err(err:LifetimeMismatch<never>){this.report=err;this.count++;return guaranteed}
    created:ExplicitLifetimeRequired|null=null;
    count=0;
    create_err(e:ExplicitLifetimeRequired){this.created=e;return this}
    emit(){this.count++}
    dcx(){return this}
}
const {ResolvedArg}=rbv;
export class Reporter extends Ctx implements NiceRegionError<never>{
    readonly sess=new ErrorSink();
    readonly intravisit=new Walks();
    readonly first=hirId();
    readonly last=hirId();
    readonly inputs=[ref({hir_id:this.first,ident:{name:{}}}),ref({hir_id:this.last,ident:{name:{}}})];
    readonly fn={decl:{inputs:this.inputs,output:{span(){return span}}},header:{is_async(){return false}}};
    error:Failure|null=null;
    proper=true;
    implicit=false;
    enabled=true;
    owner=key;
    second=new Key(2);
    sub=early;
    sup=anon;
    lookup=0;
    name="'_";
    constructor(){
        super();
        this.with_terms([new Term([other]),new Term([anon])],ident);
    }
    dcx(){return this.sess}
    regions():[Span,Lifetime,Lifetime]|null{return this.enabled?[span,this.sub,this.sup]:null}
    is_suitable_region(_scope:object,r:object){
        return this.proper?{scope:key,region_def_id:r===other?this.second:this.owner,is_impl_item:this.implicit}:null;
    }
    named_bound_var(id:HirId){return resolved(ResolvedArg.EarlyBound,id===this.first?key:this.second,null)}
    hir_node_by_def_id(){return {tag:"Expr",kind:this.closure?"Closure":"Block",fn_sig:()=>this.fn}}
    item_name(_id:DefId){return this.name}
    any_free_region_meets(t:Ty,predicate:(region:Region)=>boolean){
        this.lookup++;
        if(!(t instanceof Term))throw Error("unknown type");
        return t.regions.some(predicate);
    }
}
if(import.meta.main){
    const {events,off}=traceEvents();
    const ctx=new Reporter();
    const a=named(ctx);
    if(!a)throw Error("missing diagnostic");
    a.emit();
    const first=ctx.sess.created;
    if(!first||first.tag!=="WithIdent"||first.link_nomicon||first.new_ty_span!==span||first.simple_ident!==ident)throw Error("identifier");
    const term=first.new_ty;
    if(!(term instanceof Term)||term.regions[0]!==early)throw Error("fold");
    console.log(first.diagnostic.code,first.tag,first.named,ctx.sess.count);
    const alias=new Term([anon]);
    alias.tag={tag:"Ref",inner:new Term([anon,early]),mutability:ty.Mutability.Mut};
    ctx.with_terms([new Term([other]),alias],null);
    ctx.sub=anon;
    ctx.sup=early;
    const b=named(ctx);
    if(!b)throw Error("mutable");
    b.emit();
    const second=ctx.sess.created;
    if(!second||second.tag!=="WithParamType"||!second.link_nomicon||second.new_ty_span!==null||ctx.lookup!==1)throw Error("alias");
    console.log(second.diagnostic.code,second.tag,second.new_ty_span===null,second.link_nomicon,ctx.sess.count);
    ctx.sup=eternal;
    if(named(ctx))throw Error("static");
    ctx.sup=early;
    ctx.implicit=true;
    if(named(ctx))throw Error("impl");
    off();
    console.log("追蹤",events.length);
}
