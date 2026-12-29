import {provide} from "../output/rustc_passes/src/upvars";
import type {DefId,Providers,TyCtxt,Upvars} from "../output/rustc_passes/src/upvars.api";
import {Kind,Expr,type Body,type HirId,type LocalDefId,type Span} from "../output/rustc_hir/src/intravisit.bodies";
import {Pat,Kind as P,Res,QPathKind,type QPath} from "../output/rustc_hir/src/intravisit.patterns";
import {Bodies,expr,hir,lambda,local} from "./nested-bodies-aot";
import {span} from "./hir-nodes";
import {ItemLocalId} from "../src/host-api";

export function id(owner:number,index:number):HirId{
    return {owner:{def_id:local(owner)},local_id:new ItemLocalId(index)};
}
export function at():Span{return {} as Span}
export function bind(owner:number,index:number,inner:Pat|null=null){
    return new Pat(hir(90),P.Binding(id(owner,index),{name:{}},inner),span);
}
export function path(owner:number,index:number,first:Span):QPath{
    return {tag:QPathKind.Resolved,maybe_qself:null,
        path:{span:first,res:{tag:Res.Local,var_id:id(owner,index)},segments:[{}]}};
}
export function use(owner:number,index:number,first:Span){
    return expr(Kind.Path(path(owner,index,first)));
}
export class QueryId implements DefId{
    constructor(readonly value:LocalDefId){}
    expect_local(){return this.value}
}
export class Queries implements Providers{
    untouched=77;
    declare upvars_mentioned:Providers["upvars_mentioned"];
}
export class Captures implements TyCtxt{
    readonly providers=new Queries();
    readonly intravisit=new Bodies();
    readonly allocated:Upvars[]=[];
    readonly seen:number[]=[];
    readonly arena={alloc:(x:Upvars)=>{this.allocated.push(x);return x}};
    constructor(){provide(this.providers)}
    register(n:number,value:Expr,pat:Pat){
        const body:Body={params:[{pat,hir_id:hir(n),span,ty_span:span}],value};
        this.intravisit.definitions.set(n,body);
    }
    is_closure_like(id:DefId){return id.expect_local().local_def_index!==0}
    hir_maybe_body_owned_by(id:LocalDefId){return this.intravisit.definitions.get(id.local_def_index)??null}
    upvars_mentioned(id:LocalDefId):Upvars|null{
        this.seen.push(id.local_def_index);
        return this.providers.upvars_mentioned(this,new QueryId(id));
    }
}
export function sample(){
    const tcx=new Captures();
    const first=at(),second=at(),three=at();
    tcx.register(2,expr(Kind.Array([use(1,1,at()),use(8,1,first),use(8,1,at()),use(2,1,at())])),bind(2,1));
    tcx.register(1,expr(Kind.Array([lambda(2),use(8,1,at()),use(1,1,at()),
        expr(Kind.Assign(use(9,1,three),use(8,2,second)))])),bind(1,1));
    const result=tcx.upvars_mentioned(local(1));
    if(!result||tcx.providers.untouched!==77||tcx.allocated.length!==2)throw Error("unexpected query");
    if(result.get(id(8,1))?.span!==first||result.get(id(8,2))?.span!==second||result.get(id(9,1))?.span!==three)
        throw Error("span order");
    return {tcx,result,first,second,three};
}
if(import.meta.main){
    const {result,tcx}=sample();
    for(const {key} of result.iter())console.log(key.owner.def_id.local_def_index,key.local_id.index());
    console.log(tcx.seen.join(","),tcx.allocated.length);
}
