// Inputs supplied by a borrow checking client. Verify the graph, region,
// visitor and type-query contracts in their declaring modules first.
import {flagConstants} from "./folder-erasure";
import {binding} from "./flow-bindings";
import {signature} from "./lint-handler";
import {entries,find,inputMethod,same} from "./query-contract";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import {typeVisitor} from "./type-visitation";
import type {Directives} from "./use";

// Resolve the concrete type aliases separately from value constructors.
export function visitorKinds(ctx:RecordIndex){
  const s=ctx.scope,ty=binding(s,"Ty","struct").owner;
  const typeKind=find(s,"ty::TyKind"),regionKind=find(s,"ty::RegionKind");
  signature(typeKind.owner,"pub fn kind(self)->TyKind<'tcx>");
  signature(typeKind.owner,"pub type TyKind<'tcx>=ir::TyKind<TyCtxt<'tcx>>;");
  signature(regionKind.owner,"pub type RegionKind<'tcx>=IrRegionKind<TyCtxt<'tcx>>;");
  const k=find(typeKind.owner,"ir::TyKind"),r=find(regionKind.owner,"IrRegionKind");
  const tags=[...entries(k).keys()],regions=[...entries(r).keys()];
  signature(k.owner,"Alias(IsRigid,AliasTy<I>),");
  // Alias in the type namespace is an explicit use. The tuple pattern
  // resolves in the value namespace through the IR variant glob.
  const alias=find(s,"ty::Alias");
  need(alias.owner===typeKind.owner&&alias.kind==="type","Alias type name");
  signature(alias.owner,"pub type Alias<'tcx,K>=ir::Alias<TyCtxt<'tcx>,K>;");
  signature(ty,"pub use rustc_type_ir::*;");
  signature(k.owner.parent?.(),"pub use TyKind::*;");
  const aliasTy=find(s,"ty::AliasTy");
  need(aliasTy.owner===alias.owner,"alias type wrapper");
  signature(alias.owner,"pub type AliasTy<'tcx>=ir::AliasTy<TyCtxt<'tcx>>;");
  same(alias.owner,"ir::AliasTy",find(k.owner,"AliasTy"));
  const path=find(k.owner,"AliasTy").owner;
  signature(path,"pub type AliasTy<I>=Alias<I,AliasTyKind<I>>;");
  signature(path,"pub struct Alias<I:Interner,K>{pub kind:K,pub args:I::GenericArgs,");
  for(const tag of ["Projection","Inherent","Opaque","Free"])need(entries(find(k.owner,"AliasTyKind")).has(tag),"alias kind");
  return {tags,regions,k,r,ty};
}
const quote=(s:string)=>JSON.stringify(s);
export function regionInputs(ctx:RecordIndex,d:Directives,bit:string){
  const s=ctx.scope,names=new Set(["FxHashMap","DefId","ty","Flags","GenericArgs","Region","RegionVid","Ty","TyCtxt",
    "TypeSuperVisitable","TypeVisitable","TypeVisitor","bug","debug","instrument","DefiningUse","RegionCtxt","ConstraintSccIndex"]);
  for(const u of d.uses){
    need(!u.vis&&!u.extern&&!u.glob&&u.path.at(-1)===u.local&&names.delete(u.local),"region input import "+u.local);
    const p=u.path.join("::");
    if(u.local==="FxHashMap"){
      const b=s.find([u.local]);
      need(p==="rustc_data_structures::fx::FxHashMap"&&(b?.hashMap||b?.owner.registry?.startsWith("rustc-hash-")||
        b?.external==="rustc_hash::FxHashMap"),"region map");
    }else if(u.local==="instrument"||u.local==="debug"){
      const origin=s.macro([u.local])?.owner;
      need(p==="tracing::"+u.local&&origin?.registry?.startsWith(u.local==="debug"?"tracing-":"tracing-attributes-"),"tracing "+u.local);
    }else same(s,p,binding(s,u.local));
  }
  need(!names.size&&!d.modules.length&&s.macro(["bug"])?.owner.id==="rustc_span::macros"&&
    ["Default","Vec","Some","unreachable"].every(x=>s.prelude(x)),"region bounds imports");
  const region=binding(s,"RegionCtxt","struct").owner,vid=binding(s,"RegionVid","struct"),scc=binding(s,"ConstraintSccIndex","struct");
  need(vid.indexType&&scc.indexType&&s.orderedIndex?.([vid.name]),"region indices");
  same(region,"RegionVid",vid);same(region,"ConstraintSccIndex",scc);
  const header="impl<'a,'tcx>RegionCtxt<'a,'tcx>";
  inputMethod(ctx,region,header,"fn representative(&self,vid:RegionVid)->Representative");
  inputMethod(ctx,region,header,"fn max_placeholder_universe_reached(&self,scc:ConstraintSccIndex,)->UniverseIndex");
  signature(binding(region,"UniverseIndex").owner,"pub fn is_root(self)->bool");
  signature(binding(region,"Representative").owner,"fn rvid(self)->RegionVid");
  for(const field of ["infcx:&'a BorrowckInferCtxt<'tcx>","universal_region_relations:&'a UniversalRegionRelations<'tcx>",
    "constraint_sccs:ConstraintSccs","rev_scc_graph:ReverseSccGraph","scc_values:RegionValues<'tcx,ConstraintSccIndex>"])
    signature(region,"pub(super)"+field+",");
  const infer=binding(region,"BorrowckInferCtxt","struct").owner;
  signature(infer,"impl<'tcx>Deref for BorrowckInferCtxt<'tcx>{type Target=InferCtxt<'tcx>;fn deref(&self)->&Self::Target{&self.infcx}}");
  const tcx=binding(s,"TyCtxt"),ty=binding(s,"Ty").owner,icx=binding(infer,"InferCtxt").owner;
  same(icx,"TyCtxt",tcx);
  signature(icx,"pub tcx:TyCtxt<'tcx>,");
  const partition=binding(region,"ConstraintSccs","type").owner,groups=binding(partition,"Sccs").owner;
  signature(partition,"type ConstraintSccs=Sccs<RegionVid,ConstraintSccIndex>;");
  same(partition,"RegionVid",vid);same(partition,"ConstraintSccIndex",scc);
  for(const m of ["fn scc(&self,r:N)->S","fn successors(&self,scc:S)->&[S]","fn all_sccs(&self)->impl Iterator<Item=S>+'static"])
    inputMethod(ctx,groups,"impl<N:Idx,S:Idx+Ord>Sccs<N,S>",m);
  const reverse=binding(region,"ReverseSccGraph","struct").owner;
  inputMethod(ctx,reverse,"impl ReverseSccGraph","fn upper_bounds(&self,scc0:ConstraintSccIndex)->impl Iterator<Item=RegionVid>");
  same(reverse,"ConstraintSccIndex",scc);same(reverse,"RegionVid",vid);
  need(ctx.load(reverse)?.includes("export class ReverseSccGraph"),"translated upper bounds");
  const values=binding(region,"RegionValues").owner;
  same(values,"RegionVid",vid);
  signature(values,"fn add_region(&mut self,r_to:N,r_from:N)->bool");
  signature(values,"fn universal_regions_outlived_by(&self,r:N)->impl Iterator<Item=RegionVid>");
  const rel=binding(region,"UniversalRegionRelations").owner;
  same(rel,"RegionVid",vid);
  signature(rel,"fn outlives(&self,fr1:RegionVid,fr2:RegionVid)->bool");
  const use=binding(s,"DefiningUse","struct").owner;
  same(use,"RegionVid",vid);
  signature(use,"arg_regions:Vec<RegionVid>,hidden_type:ProvisionalHiddenType<'tcx>,");
  need(binding(use,"ProvisionalHiddenType").owner===ty,"hidden ty");
  signature(ty,"pub ty:Ty<'tcx>,");
  signature(ty.child("util"),"pub fn opt_alias_variances(self,kind:impl Into<ty::AliasTermKind<'tcx>>,)->Option<&'tcx[ty::Variance]>");
  signature(ty.parent?.()?.child("queries"),"query generics_of(key:DefId)->&'tcx ty::Generics");
  signature(binding(ty,"Generics").owner,"pub parent_count:usize,");
  signature(binding(s,"GenericArgs").owner,"pub fn iter(self)-><Self as IntoIterator>::IntoIter");
  const visit=binding(s,"TypeVisitor").owner;
  for(const name of ["Flags","TypeSuperVisitable","TypeVisitable"])need(binding(s,name).owner===visit,"visitor trait");
  signature(visit,"fn flags(&self)->TypeFlags;");
  same(visit,"TypeFlags",find(s,"ty::TypeFlags"));
  const {k,r,tags,regions}=visitorKinds(ctx);
  for(const name of ["Closure","Coroutine","CoroutineClosure"]){
    signature(k.owner,name+"(I::"+name+"Id,I::GenericArgs),");
    signature(tcx.owner.child("impl_interner"),"type "+name+"Id=DefId;");
  }
  signature(r.owner,"ReVar(RegionVid),");
  for(const [enumType,names] of [[k,["Closure","Coroutine","CoroutineClosure"]],[r,["ReBound","ReVar"]],[find(s,"ty::Variance"),["Bivariant"]]] as const)
    for(const name of names){
      const v=s.variant(["ty",name]);
      need(v?.name===enumType.name&&v.owner===enumType.owner&&v.variant===name,"ty::"+name);
    }
  const variance=ctx.typeImport(s,["ty","Variance"]),visitor=typeVisitor(ctx,visit);
  const flags=flagConstants({...ctx,scope:ty},"TypeFlags",[bit]);
  const spec=ctx.inputs(s,`import type {Index,IndexValues} from "@rc2ts/collections";
import type {ReverseSccGraph} from ${quote(ctx.relative(reverse))};
import type {TypeSuperVisitable, TypeVisitable} from ${quote(visitor.spec)};
import type {Variance} from ${quote(variance)};
export type RegionVid = Index<"RegionVid">;
export type ConstraintSccIndex = Index<"ConstraintSccIndex">;
export type DefId = { readonly krate:number; readonly index:number };
export interface DefiningUse<L>{arg_regions:IndexValues<RegionVid>;hidden_type:{ty:Ty<L>}}
export interface GenericArgs<L>{iter():readonly TypeVisitable<Context<L>>[]}
export interface Region<L>{
    kind(): {tag:${regions.indexOf("ReVar")};node:RegionVid}
        | {tag:${regions.indexOf("ReError")};guar:unknown}
        | {tag:${regions.flatMap((n,i)=>n==="ReVar"||n==="ReError"?[]:[i]).join("|")};node:unknown};
}
type AliasKind<L> = {readonly tag:"Projection"|"Inherent"|"Opaque"|"Free";readonly def_id:DefId};
type Kind<L> = {tag:"Closure"|"Coroutine"|"CoroutineClosure";def_id:DefId;args:GenericArgs<L>}
    | {tag:"Alias";kind:AliasKind<L>;args:GenericArgs<L>}
    | {tag:${tags.filter(x=>!["Closure","Coroutine","CoroutineClosure","Alias"].includes(x)).map(quote).join("|")}};
export interface Ty<L> extends TypeSuperVisitable<Context<L>> {kind():Kind<L>;flags():number}
export interface Context<L>{
    readonly Ty:Ty<L>;
    readonly Clauses:TypeSuperVisitable<Context<L>>;
    readonly ErrorGuaranteed:unknown;
}
export interface TyCtxt<L>{
    generics_of(id:DefId):{parent_count:number};
    opt_alias_variances(kind:AliasKind<L>):readonly Variance[]|null;
}
export interface RegionCtxt<L>{
    infcx:{tcx:TyCtxt<L>};
    representative(v:RegionVid):{rvid():RegionVid};
    max_placeholder_universe_reached(s:ConstraintSccIndex):{is_root():boolean};
    constraint_sccs:{
        all_sccs():Iterable<ConstraintSccIndex>;
        successors(s:ConstraintSccIndex):readonly ConstraintSccIndex[];
        scc(v:RegionVid):ConstraintSccIndex;
    };
    rev_scc_graph:ReverseSccGraph;
    scc_values:{
        universal_regions_outlived_by(s:ConstraintSccIndex):{all(f:(v:RegionVid)=>boolean):boolean};
        add_region(to:ConstraintSccIndex,from:ConstraintSccIndex):boolean;
    };
    universal_region_relations:{outlives(a:RegionVid,b:RegionVid):boolean};
}
`);
  return {spec,variance,visitor:visitor.spec,flags:flags.spec,regions};
}
