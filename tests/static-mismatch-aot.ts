import {try_report_mismatched_static_lifetime as report} from "../output/rustc_trait_selection/src/error_reporting/infer/nice_region_error/mismatched_static_lifetime";
import {type Binding,type Code,type Failure,type Origin,type Node as Item,type NiceRegionError,type TyCtxt,
    type MismatchedStaticLifetime,RegionResolutionError as Fail,SubregionOrigin as O,hir,ObligationCauseCode as C}
    from "../output/rustc_trait_selection/src/error_reporting/infer/nice_region_error/mismatched_static_lifetime.api";
import {ty,TypeVisitor,type Kind,type Ty,type TraitObjectVisitor,type TraitSpan,type DefId} from "../output/rustc_trait_selection/src/error_reporting/infer/nice_region_error/static_impl_trait.objects";
import {LifetimeKind,TyKind,type HirId} from "../output/rustc_hir/src/intravisit.walk";
import {Node,Bound,Path,hirId,kind,traitSpan as site} from "./hir-nodes";
import {Explain,diagnostic} from "./region-explanation-aot";
import {early,eternal,guaranteed} from "./lifetime-conflict-aot";
import {R,key,span} from "./region-params-aot";
import {SubdiagnosticForIntroducesStaticBecauseUnmetLifetimeReq as Unmet} from "../output/rustc_trait_selection/src/diagnostics.static";

export const binding={lo:5,hi:11,is_dummy(){return !this.hi}} as Binding;
export const one={krate:1,index:5},two={krate:2,index:5};
export const point={} as typeof span;
export const left=site(point);
export const right=site(span);
export function code<K extends C,T,P,D>(tag:K,binding_span:T,parent:P,impl_def_id:D){return {tag,binding_span,parent,impl_def_id}}
export class Cause{
    constructor(public code_:Code,readonly span=binding){}
    code(){return this.code_}
}
function value<K extends ty>(tag:K,re:R,preds:Term){return {tag,re,preds}}
export class Term implements Ty{
    visits=0;
    principals=0;
    constructor(readonly id:DefId|null,readonly re:R=eternal,readonly children:Term[]=[],readonly tuple=false){}
    kind():Kind{return value(this.tuple?ty.Tuple:ty.Dynamic,this.re,this)}
    principal_def_id(){this.principals++;return this.id}
    super_visit_with(visitor:TraitObjectVisitor){
        this.visits++;
        for(let child of this.children)TypeVisitor.visit_ty(visitor,child);
    }
}
export function object(first:TraitSpan,id:DefId|null,lt=LifetimeKind.ImplicitObjectLifetimeDefault,types:Node[]=[]){
    const lifetime={hir_id:hirId(),ident:{name:{}},kind:lt};
    const bound=new Bound(new Path(types,[],id),first);
    return new Node(kind(TyKind.TraitObject,null,lifetime,null,null,[bound],null));
}
export function item(self_ty:Node):Item{return {tag:hir.Node.Item,kind:{tag:hir.ItemKind.Impl,self_ty}}}
export function concrete(cause:Cause,sub=eternal,sup=early):Failure<never>{
    const origin:Origin={tag:O.Subtype,trace:{cause}};
    return {tag:Fail.ConcreteFailure,origin,sub,sup};
}
export class Context implements NiceRegionError<never>,TyCtxt<never>{
    readonly generic_param_scope=key;
    readonly lookup=new Explain();
    readonly intravisit=this.lookup.intravisit;
    readonly parentCause=new Cause(code(C.WhereClause,binding,null,null));
    readonly cause=new Cause(code(C.MatchImpl,null,this.parentCause,key));
    error:Failure<never>|null=concrete(this.cause);
    node:Item|null=null;
    emitted:MismatchedStaticLifetime|null=null;
    emittedCount=0;
    lookups=0;
    types=0;
    defs=0;
    term=new Term(null);
    tcx(){return this}
    named_bound_var(id:HirId){return this.lookup.named_bound_var(id)}
    is_suitable_region(scope:object,r:object){return this.lookup.is_suitable_region(scope,r)}
    hir_node_by_def_id(){return this.lookup.hir_node_by_def_id()}
    generics_of(){return this.lookup.generics_of()}
    parent(){return this.lookup.parent()}
    hir_get_generics(){return this.lookup.hir_get_generics()}
    item_name(){return this.lookup.name}
    def_span(){this.defs++;return span}
    hir_get_if_local(id:DefId){
        if(id!==key)throw Error("impl lookup");
        this.lookups++;
        return this.node;
    }
    type_of(id:DefId){
        if(id!==key)throw Error("type lookup");
        this.types++;
        return this;
    }
    instantiate_identity(){return this}
    skip_norm_wip(){return this.term}
    dcx(){return this}
    emit_err(err:MismatchedStaticLifetime){this.emittedCount++;this.emitted=err;return guaranteed}
    collect(){
        if(report(this)!==guaranteed||!this.emitted)throw Error("no report");
        return this.emitted;
    }
}
export function run(){
    const ctx=new Context();
    ctx.node=item(object(right,two,LifetimeKind.ImplicitObjectLifetimeDefault,[object(left,one)]));
    const duplicate=new Term({krate:1,index:5});
    ctx.term=new Term(null,early,[new Term(one),new Term(two),duplicate],true);
    let err=ctx.collect(),notes=err.implicit_static_lifetimes;
    if(notes.length!==4||notes[0].span!==left||notes[1].span!==point||notes[2].span!==right||notes[3].span!==span)
        throw Error("trait order");
    if(ctx.types!==1||ctx.intravisit.bounds!==4||ctx.defs!==0||!err.expl)throw Error("visits");
    const diag=diagnostic();
    Unmet.add_to_diag(err.unmet_lifetime_reqs,diag);
    err.expl.add_to_diag(diag);
    const [unmet,expl]=diag.diag!.children;
    console.log(notes[0].message);
    const msg=unmet.messages[0][0];
    if(typeof msg==="string"||!("inline" in msg))throw Error("message");
    console.log(msg.inline);
    console.log(expl.messages[0][0]);
    ctx.node=null;
    ctx.parentCause.code_=code(C.WhereClauseInExpr,binding,null,null);
    const remote=ctx.collect();
    console.log(remote.does_not_outlive_static_from_impl.tag,ctx.emittedCount,ctx.types);
}
if(import.meta.main)run();
