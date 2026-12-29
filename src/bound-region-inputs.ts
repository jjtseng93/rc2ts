import {flowVisitor} from "./bound-region-visitor";
import {definition} from "./expansion-bridge";
import {flagConstants} from "./folder-erasure";
import {folderMethods} from "./folder-methods";
import {signature,variantTags} from "./lint-handler";
import type {RecordIndex} from "./record-index";
import {binderDepth} from "./region-folder";
import {need} from "./traversal-model";
import type {Directives} from "./use";

export function boundRegionInputs(ctx:RecordIndex,d:Directives,checked:boolean){
  const paths=new Set(["std::ops::ControlFlow","rustc_data_structures::fx::FxIndexSet","rustc_span::bug","rustc_type_ir::TypeFoldable","crate::ty",
    ...["Binder","Flags","Ty","TyCtxt","TypeFlags","TypeSuperVisitable","TypeVisitable","TypeVisitor"].map(n=>"crate::ty::"+n)]);
  const s=ctx.scope;
  for(const u of d.uses)need(!u.vis&&!u.glob&&!u.extern&&u.path.at(-1)===u.local&&paths.delete(u.path.join("::")),"bound visitor import "+u.local);
  need(!paths.size&&!d.modules.length&&s.prelude("Default")&&s.prelude("FnMut"),"bound visitor prelude");
  const fx=s.find(["FxIndexSet"]);
  need(fx?.owner.id==="rustc_data_structures::fx","ordered set");
  signature(fx.owner,"pub type FxIndexSet<V>=indexmap::IndexSet<V,FxBuildHasher>;");
  definition(s,"bug","macro","rustc_span::macros");
  const fold=definition(s,"TypeFoldable","trait","rustc_type_ir::fold");
  const owner=definition(s,"TypeVisitor","trait","rustc_type_ir::visit");
  for(const n of ["TypeVisitable","TypeSuperVisitable","Flags"])definition(s,n,"trait",owner.id);
  signature(owner,"fn flags(&self)->TypeFlags;");
  const root=definition(s,"ty::DebruijnIndex","struct","rustc_type_ir");
  const binder=definition(s,"ty::BoundVarIndexKind","enum","rustc_type_ir::binder");
  const sty=definition(s,"Binder","type","rustc_middle::ty::sty");
  signature(sty,"pub type Binder<'tcx,T>=ir::Binder<TyCtxt<'tcx>,T>;");
  signature(sty,"pub type TyKind<'tcx>=ir::TyKind<TyCtxt<'tcx>>;");
  const region=s.variant(["ty","ReBound"])?.owner,t=definition(sty,"ir::TyKind","enum","rustc_type_ir::ty_kind");
  need(region?.id==="rustc_type_ir::region_kind"&&t?.id==="rustc_type_ir::ty_kind","binding patterns");
  const ct=definition(s,"ty::ConstKind","type","rustc_middle::ty::consts");
  signature(ct,"pub type ConstKind<'tcx>=ir::ConstKind<TyCtxt<'tcx>>;");
  const k=definition(ct,"ir::ConstKind","enum","rustc_type_ir::const_kind");
  signature(region,"ReBound(BoundVarIndexKind,BoundRegion<I>),");
  signature(binder,"pub enum BoundVarIndexKind{Bound(DebruijnIndex),Canonical,}");
  signature(binder,"pub enum BoundRegionKind<I:Interner>{Anon,NamedForPrinting(I::Symbol),Named(I::DefId),ClosureEnv,}");
  signature(binder,"pub kind:BoundRegionKind<I>,");
  signature(t,"Alias(IsRigid,AliasTy<I>),");
  signature(t,`pub enum AliasTyKind<I:Interner>{
    Projection{def_id:I::TraitAssocTyId},Inherent{def_id:I::InherentAssocTyId},
    Opaque{def_id:I::OpaqueTyId},Free{def_id:I::FreeTyAliasId},
  }`);
  signature(k,"Alias(ty::IsRigid,ty::AliasConst<I>),");
  const type=s.find(["ty","TyCtxt"])?.owner;
  need(type?.id==="rustc_middle::ty::context","type context");
  const util=type.parent?.()?.child("util");
  need(util?.id==="rustc_middle::ty::util","type context utility");
  signature(util,"pub fn expand_free_alias_tys<T:TypeFoldable<TyCtxt<'tcx>>>(self,value:T)->T");
  signature(binder,"pub fn skip_binder(self)->T");
  const flags=flagConstants(ctx,"TypeFlags",["HAS_FREE_REGIONS"]).spec;
  const depth=binderDepth(ctx,root,checked);
  const {spec,inputs}=flowVisitor(ctx,owner);
  const methods=folderMethods(ctx,fold);
  return ctx.provide(s,"bound",`import {DebruijnIndex as Depth} from "${depth}"
import type {TypeSuperVisitable,TypeVisitable} from "${spec}"
import type {TypeSuperFoldable,TypeFoldable} from "${methods.spec}"
import type {TypeFlags} from "${flags}"
export {TypeVisitor,type TypeSuperVisitable,type TypeVisitable} from "${spec}"
export type {TypeFoldable} from "${methods.spec}"
export {TypeFlags} from "${flags}"
export {ControlFlow,panic as bug} from "@rc2ts/compat"
// Like Rust's Result = () specialization, a consumer can dispatch
// to the infallible walk without inspecting a residual at each step.
import {TypeVisitor as Visitor} from "${spec}"
export abstract class Unit<I extends import("${inputs}").Interner> extends Visitor<I>{
    declare Result:void
}
export type bool=boolean
export type Flow=void|true
export type FnMut<T,R=void>=(v:T)=>R
export type Pred<T>=FnMut<T,bool>|{each:FnMut<T,bool>}|{all:FnMut<T,bool>}
export function call<T>(f:Pred<T>,v:T){
    if(typeof f==="function")return f(v)
    if("each" in f)return f.each(v)
    return f.all(v)
}
export interface Flags{flags():{intersects(f:TypeFlags):boolean}}
type Folded<I,T>=TypeFoldable<TyCtxt<I>,T>&TypeVisitable<TyCtxt<I>>
export type Binder<I,T>=TypeSuperVisitable<TyCtxt<I>>&{skip_binder():T}
export type FoldBinder<I,T>=Binder<I,Folded<I,T>&T>
export abstract class TyCtxt<I>{
    declare readonly Ty:Ty<I>
    declare readonly Const:ty.Const<I>
    declare readonly Clauses:Clauses<I>
    declare readonly Region:ty.Region<I>
    declare readonly ErrorGuaranteed:object
    abstract expand_free_alias_tys<T>(v:Folded<I,T>&T):Folded<I,T>&T
}
export interface Clauses<I> extends TypeSuperFoldable<TyCtxt<I>,Clauses<I>>,TypeSuperVisitable<TyCtxt<I>>{}
export interface Ty<I> extends TypeSuperFoldable<TyCtxt<I>,Ty<I>>,TypeSuperVisitable<TyCtxt<I>>,Flags{
    kind():TyKind
}
${variantTags(region,"RegionKind")}
${variantTags(binder,"BoundVarIndexKind")}
${variantTags(t,"AliasTyKind")}
${variantTags(t,"TyKind","Tag")}
${variantTags(k,"ConstKind","ConstTag")}
type TyKind={tag:Tag.Alias;alias:{kind:{tag:AliasTyKind;def_id:bigint}}}|{tag:Exclude<Tag,Tag.Alias>}
type ReBound={tag:RegionKind.ReBound;br:{kind:ty.BoundRegionKind<unknown>}}&
    ({index:BoundVarIndexKind.Bound;debruijn:Depth}|{index:BoundVarIndexKind.Canonical})
export type Kind=ReBound|{tag:RegionKind.ReError;guar:object}|{tag:Exclude<RegionKind,RegionKind.ReBound|RegionKind.ReError>}
export namespace ty{
    export type DebruijnIndex=Depth
    export function INNERMOST(){return Depth.from_u32(0)}
    export interface Region<I>{kind():Kind}
    export interface Const<I> extends TypeSuperFoldable<TyCtxt<I>,Const<I>>,TypeSuperVisitable<TyCtxt<I>>{
        kind():{tag:ConstTag}
    }
    export type BoundRegionKind<I>={tag:"Anon"|"ClosureEnv";def_id:null}|{tag:"Named";def_id:bigint}|{tag:"NamedForPrinting";name:string;def_id:null}
    export function ReBound(k:Kind){return k.tag===RegionKind.ReBound?k:null}
    export function Bound(b:ReBound|null){return b&&b.index===BoundVarIndexKind.Bound?b:null}
    export function Alias(k:TyKind){return k.tag===Tag.Alias?k.alias:null}
    export const {Projection,Inherent,Opaque,Free}=AliasTyKind
    export namespace ConstKind{
        export function Alias(k:{tag:ConstTag}){return k.tag===ConstTag.Alias}
    }
}
// IndexSet uses structural equality. The distinct payload types separate
// named ids, printable names and the two nullary variants.
export class FxIndexSet<T extends ty.BoundRegionKind<unknown>> {
    private slots=new Map<bigint|string|boolean,T>()
    static default<T extends ty.BoundRegionKind<unknown>>(){return new FxIndexSet<T>()}
    insert(v:T){
        let key=v.tag==="Named"?v.def_id:v.tag==="NamedForPrinting"?v.name:v.tag==="Anon"
        if(this.slots.has(key))return false
        this.slots.set(key,v)
        return true
    }
    len(){return this.slots.size}
    [Symbol.iterator](){return this.slots.values()}
}
`);
}
