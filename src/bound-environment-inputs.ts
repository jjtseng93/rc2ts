// Borrow compiler objects for region identity and the predicate methods.
// The standard iterator adaptors must be lazy: later clauses must not
// run before the current bound has been inserted, traced or rejected.
import {basename} from "node:path";
import {edgeSets,relationProvider} from "./edge-tables";
import {definition} from "./expansion-bridge";
import {binding} from "./flow-bindings";
import {sameBinding} from "./input-shapes";
import {signature} from "./lint-handler";
import {testProviderTokens,type RecordIndex,type RecordScope} from "./record-index";
import {requireShape,type Capture} from "./record-repetitions";
import {internedRegions,regionRelations} from "./region-relations";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";
import {substitute} from "./visitor-walker";
import {emitted} from "./word-codec";

function types(s:RecordScope){
  edgeSets(s);
  need(s.prelude("Vec")&&s.prelude("IntoIterator")&&s.prelude("Clone")&&
    s.macro(["bug"])?.owner.id==="rustc_span::macros","environment imports");
  const query=definition(s,"OutlivesBound","enum","rustc_middle::traits::query");
  signature(query,`pub enum OutlivesBound<'tcx>{
    RegionSubRegion(ty::Region<'tcx>,ty::Region<'tcx>),
    RegionSubParam(ty::Region<'tcx>,ty::ParamTy),
    RegionSubAlias(ty::Region<'tcx>,ty::AliasTy<'tcx>),
  }`);
  const generic=definition(s,"GenericKind","enum","rustc_infer::infer::region_constraints");
  signature(generic,`pub enum GenericKind<'tcx>{
    Param(ty::ParamTy),Placeholder(ty::PlaceholderType<'tcx>),Alias(ty::AliasTy<'tcx>),
  }`);
  internedRegions(s,"ty::Region");
  const regions=definition(s,"ty::RegionKind","type","rustc_middle::ty::region");
  signature(regions,"pub type RegionKind<'tcx>=IrRegionKind<TyCtxt<'tcx>>;");
  const ir=regions.find(["IrRegionKind"]);
  need(ir?.owner.id==="rustc_type_ir::region_kind"&&ir.name==="RegionKind","region variants");
  signature(ir.owner,`pub enum RegionKind<I:Interner>{
    ReEarlyParam(I::EarlyParamRegion),ReBound(BoundVarIndexKind,BoundRegion<I>),ReLateParam(LateParamRegion<I>),
    ReStatic,ReVar(RegionVid),RePlaceholder(PlaceholderRegion<I>),ReErased,ReError(I::ErrorGuaranteed),
  }`);
  const sty=definition(s,"ty::ParamTy","struct","rustc_middle::ty::sty");
  signature(sty,"pub struct ParamTy{pub index:u32,pub name:Symbol,}");
  signature(sty,"pub type AliasTy<'tcx>=ir::AliasTy<TyCtxt<'tcx>>;");
  signature(sty,"pub type Binder<'tcx,T>=ir::Binder<TyCtxt<'tcx>,T>;");
  const alias=definition(sty,"ir::Alias","struct","rustc_type_ir::ty::alias");
  signature(alias,"pub type AliasTy<I>=Alias<I,AliasTyKind<I>>;");
  signature(alias,`pub struct Alias<I:Interner,K>{pub kind:K,pub args:I::GenericArgs,
    #[derive_where(skip(Debug))] #[type_visitable(ignore)] #[type_foldable(identity)] #[lift(identity)]
    pub(crate) _use_alias_new_instead:(),}`);
  signature(definition(sty,"ir::AliasTyKind","enum","rustc_type_ir::ty_kind"),`pub enum AliasTyKind<I: Interner>{
    Projection{def_id:I::TraitAssocTyId},Inherent{def_id:I::InherentAssocTyId},
    Opaque{def_id:I::OpaqueTyId},Free{def_id:I::FreeTyAliasId},
  }`);
  const args=definition(s,"ty::GenericArgs","struct","rustc_middle::ty::generic_args");
  signature(args,"pub struct GenericArgs<'tcx>(&'tcx GenericArgsUnsized<'tcx>);");
  signature(args,"pub type GenericArgsUnsized<'tcx>=List<GenericArg<'tcx>>;");
  const list=args.parent?.()?.child("list");
  signature(list,"pub type List<T>=RawList<(),T>;");
  signature(list,"impl<H,T:PartialEq> PartialEq for RawList<H,T>");
  signature(list,"ptr::eq(self,other)");
  const clauses=definition(s,"ty::Clause","struct","rustc_middle::ty::predicate");
  for(const text of [
    "pub type OutlivesClause<'tcx,T>=ir::OutlivesClause<TyCtxt<'tcx>,T>;",
    "pub type RegionOutlivesClause<'tcx>=OutlivesClause<'tcx,ty::Region<'tcx>>;",
    "pub type TypeOutlivesClause<'tcx>=OutlivesClause<'tcx,Ty<'tcx>>;",
    "pub type ArgOutlivesClause<'tcx>=OutlivesClause<'tcx,ty::GenericArg<'tcx>>;",
    "pub type PolyTypeOutlivesClause<'tcx>=ty::Binder<'tcx,TypeOutlivesClause<'tcx>>;",
    "pub fn as_region_outlives_clause(self)->Option<ty::Binder<'tcx,RegionOutlivesClause<'tcx>>>",
  ])signature(clauses,text);
  signature(definition(clauses,"ir::OutlivesClause","struct","rustc_type_ir::predicate"),
    "pub struct OutlivesClause<I:Interner,A>(pub A,pub Region<I>);");
  signature(definition(sty,"ir::Binder","struct","rustc_type_ir::binder"),"pub fn no_bound_vars(self)->Option<T> where T:TypeVisitable<I>,");
  signature(definition(s,"ty::ParamEnv","struct","rustc_middle::ty"),
    "pub fn caller_bounds(self,)->CallerBoundsAccessor<TyCtxt<'tcx>,impl Iterator<Item=ty::Clause<'tcx>>,NoClauses>");
}

function explicit(ctx:RecordIndex,fn:string){
  const s=ctx.scope,b=binding(s,fn,"fn"),parent=b.owner;
  need(parent.local&&parent.id===s.parent?.()?.id&&s.find([fn])?.name===fn&&parent.prelude("Iterator")&&
    sameBinding(s.find(["ty"]),binding(parent,"ty"))&&sameBinding(s.find(["OutlivesBound"]),binding(parent,"OutlivesBound"))&&
    parent.macro(["instrument"])?.owner.id==="tracing_attributes","parent bounds");
  const bIter=parent.find(["CallerBoundsIterator"]),iter=bIter?.owner,owner=iter?.parent?.();
  need(owner&&bIter?.kind==="trait"&&bIter.name==="CallerBoundsIterator"&&iter?.id==="rustc_type_ir::param_env::iterator"&&
    iter.inlineSource?.(owner)?.items.get(bIter.name),"caller bound iterator");
  signature(owner,"fn iter(self)->impl Iterator<Item=Self::Item>;");
  signature(owner,"pub fn non_trait_clauses(self)->CallerBoundsAccessor<I,Iter,NonTraitClauses>");
  const row=parent.source().items.get(fn)?.row??[],a:Capture={fn};
  requireShape(row,`#[instrument(level="debug",skip(@env))]
    pub fn @fn<'@life>(@env:ty::ParamEnv<'@life>,)->impl Iterator<Item=OutlivesBound<'@life>>{
      @env.caller_bounds().non_trait_clauses().iter()
        .filter_map(ty::Clause::as_region_outlives_clause)
        .filter_map(ty::Binder::no_bound_vars)
        .map(|ty::OutlivesClause(@left,@right)|OutlivesBound::RegionSubRegion(@right,@left))
    }`,a);
  need(a.left!==a.right&&![a.env,a.left,a.right].includes("OutlivesBound")&&a.env!=="ty","clause names");
  const api=ctx.relative(parent,"api");
  need(api==="./"+basename(api),"shared bounds module");
  const code="import {OutlivesBound,ty,Iterator} from "+JSON.stringify(api)+";\n"+substitute(`export function @fn<@life>(
    @env:ty.ParamEnv<@life>,
):Iterator<OutlivesBound<@life>> {
    return @env
        .caller_bounds()
        .non_trait_clauses()
        .iter()
        .filter_map(ty.Clause.as_region_outlives_clause)
        .filter_map(ty.Binder.no_bound_vars)
        .map(([@left,@right])=>OutlivesBound.RegionSubRegion(@right,@left))
}
`,a);
  checkSimilarity(parent.id+"::"+fn,"use rustc_middle::traits::query::OutlivesBound; use rustc_middle::ty; "+
    "use rustc_type_ir::CallerBoundsIterator; use tracing::instrument; "+row.join(" "),code);
  ctx.provide(parent,"api",apiCode());
  ctx.provide(parent,"explicit",code);
  return parent;
}

export function environmentInputs(ctx:RecordIndex,fn:string){
  const s=ctx.scope;
  types(s);
  const builder=relationProvider(ctx,binding(s,"TransitiveRelationBuilder","struct"));
  need(builder.a.build_add==="add"&&builder.a.build_freeze==="freeze","region builder");
  const b=binding(s,"FreeRegionMap","struct"),scope=b.owner;
  need(b.name==="FreeRegionMap"&&scope.source().items.get(b.name)?.row.includes("relation"),"free region field");
  const code=regionRelations(testProviderTokens(scope),()=>({...ctx,scope,relative:(p,k)=>"./"+basename(ctx.relative(p,k))}));
  need(code,"free regions");emitted(ctx,b,code);
  const parent=explicit(ctx,fn);
  ctx.provide(s,"api",`export {TransitiveRelationBuilder} from ${JSON.stringify(builder.path)};
export {FreeRegionMap} from ${JSON.stringify(ctx.relative(scope))};
export {${fn}} from ${JSON.stringify(ctx.relative(parent,"explicit"))};
export {bug} from "@rc2ts/compat";
export {debug} from "@rc2ts/linked";
export * from ${JSON.stringify(ctx.relative(parent,"api"))};
`);
}

function apiCode(){
  return `import { Interned } from "@rc2ts/collections/edge";
export type Vec<T>=T[]
export type IntoIterator<T>=readonly T[]
export type FxHashSet<T>=ReadonlySet<T>
export interface Iterator<T>{next():T|null;chain(rest:IntoIterator<T>):{next():T|null}}
export class Clauses<T>{
    constructor(private source:readonly T[]){}
    filter_map<U>(first:(x:T)=>U|null){
        let i=0
        const source=this.source
        return {
            filter_map<V>(second:(x:U)=>V|null){
                return {
                    map<W>(map:(x:V)=>W):Iterator<W>{
                        function next():W|null{
                            while(i<source.length){
                                const a=first(source.at(i++)!)
                                if(a===null)continue
                                const b=second(a)
                                if(b!==null)return map(b)
                            }
                            return null
                        }
                        return {
                            next,
                            chain(rest:IntoIterator<W>){
                                let j=0
                                return {next:()=>next()??(j<rest.length?rest.at(j++)!:null)}
                            }
                        }
                    }
                }
            }
        }
    }
}
export namespace ty{
    export const ReStatic="ReStatic",ReEarlyParam="ReEarlyParam",ReLateParam="ReLateParam",ReError="ReError",ReVar="ReVar"
    export abstract class Region<T> extends Interned{
        abstract kind():{tag:"ReStatic"|"ReEarlyParam"|"ReLateParam"|"ReError"|"ReVar"|"ReBound"|"RePlaceholder"|"ReErased"}
        abstract is_param():boolean
        abstract is_free():boolean
    }
    export type ParamTy={index:number;name:string}
    export class GenericArgs extends Interned{}
    export type AliasTy<T>={kind:{tag:"Projection"|"Inherent"|"Opaque"|"Free";def_id:{krate:number;index:number}};args:GenericArgs}
    export type OutlivesClause<T,A>=readonly [A,Region<T>]
    export function OutlivesClause<T,A>(v:A,r:Region<T>):OutlivesClause<T,A>{return [v,r]}
    declare const handle:unique symbol
    export type ArgOutlivesClause<T>=OutlivesClause<T,{[handle]:"GenericArg"}>
    export type PolyTypeOutlivesClause<T>=Binder<OutlivesClause<T,{[handle]:"Ty"}>>
    export interface Binder<A>{no_bound_vars():A|null}
    export const Binder={no_bound_vars<A>(x:Binder<A>){return x.no_bound_vars()}}
    export interface Clause<T>{as_region_outlives_clause():Binder<OutlivesClause<T,Region<T>>>|null}
    export const Clause={as_region_outlives_clause<T>(x:Clause<T>){return x.as_region_outlives_clause()}}
    export interface ParamEnv<T>{caller_bounds():{non_trait_clauses():{iter():Clauses<Clause<T>>}}}
}
export type OutlivesBound<T>=
 |{tag:"RegionSubRegion";r_a:ty.Region<T>;r_b:ty.Region<T>}
 |{tag:"RegionSubParam";r_a:ty.Region<T>;param_b:ty.ParamTy}
 |{tag:"RegionSubAlias";r_a:ty.Region<T>;alias_b:ty.AliasTy<T>}
export const OutlivesBound={
    Tag:{RegionSubRegion:"RegionSubRegion",RegionSubParam:"RegionSubParam",RegionSubAlias:"RegionSubAlias"},
    RegionSubRegion<T>(r_a:ty.Region<T>,r_b:ty.Region<T>):OutlivesBound<T>{return {tag:"RegionSubRegion",r_a,r_b}}
} as const
export type GenericKind<T>=
 |{tag:"Param";param:ty.ParamTy}
 |{tag:"Alias";alias:ty.AliasTy<T>}
 |{tag:"Placeholder";data:object}
export const GenericKind={
    Param<T>(data:ty.ParamTy):GenericKind<T>{return {tag:"Param",param:data}},
    Alias<T>(data:ty.AliasTy<T>):GenericKind<T>{return {tag:"Alias",alias:data}}
}
type Pair<T>=ty.OutlivesClause<T,GenericKind<T>>
export class FxIndexSet<P extends Pair<unknown>>{
    private rows:P[]=[]
    private byRegion=new Map<ty.Region<unknown>,Map<string,Set<object|null>>>()
    static default<T>(){return new FxIndexSet<Pair<T>>()}
    insert(p:P){
        const [kind,r]=p
        let bucket=this.byRegion.get(r)
        if(!bucket){bucket=new Map();this.byRegion.set(r,bucket)}
        let name:string,identity:object|null=null
        if(kind.tag==="Param")name="Param:"+kind.param.index+":"+kind.param.name
        else if(kind.tag==="Alias"){
            const id=kind.alias.kind.def_id
            name=kind.alias.kind.tag+":"+id.krate+":"+id.index
            identity=kind.alias.args
        }else throw TypeError("unsupported placeholder insertion")
        let seen=bucket.get(name)
        if(!seen){seen=new Set();bucket.set(name,seen)}
        if(seen.has(identity))return false
        seen.add(identity)
        this.rows.push(p)
        return true
    }
    iter(){return this.rows.slice()}
    len(){return this.rows.length}
}
`;
}
