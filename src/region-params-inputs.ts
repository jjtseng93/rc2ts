// Borrow the HIR map, instantiated region and generic argument views from
// the caller. The implemented traversal still runs through fold_regions.
import {definition} from "./expansion-bridge";
import {indexBrand} from "./index-type";
import {parts} from "./item-syntax";
import {typeName} from "./record-fields";
import {signature} from "./lint-handler";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";

export function paramInputs(ctx:RecordIndex,receiver:string,folding:string){
  const s=ctx.scope;
  const nice=definition(s,receiver,"struct","rustc_trait_selection::error_reporting::infer::nice_region_error");
  signature(nice,"generic_param_scope:LocalDefId,");
  signature(nice,"fn tcx(&self)->TyCtxt<'tcx>{self.cx.tcx}");
  const defs=definition(s,"DefId","struct","rustc_span::def_id");
  definition(s,"LocalDefId","struct",defs.id);
  signature(defs,"pub index:DefIndex,pub krate:CrateNum,");
  signature(defs,"pub fn as_local(self)->Option<LocalDefId>");
  signature(defs,"pub fn to_def_id(self)->DefId");
  need(defs.find(["DefIndex"])?.indexType&&defs.find(["CrateNum"])?.indexType,"definition indices");
  const hir=definition(s,"hir::Param","struct","rustc_hir::hir");
  definition(s,"hir::FnSig","struct",hir.id);
  signature(hir,"pub pat:&'hir Pat<'hir>,");
  signature(hir.parent?.()?.child("pat_util"),"pub fn simple_ident(&self)->Option<Ident>");
  signature(hir,"pub params:&'hir [Param<'hir>],");
  signature(hir,"pub fn id(&self)->BodyId");
  signature(hir,"pub fn is_async(self)->bool");
  signature(hir,"pub fn span(&self)->Span");
  signature(hir,"Expr(&'hir Expr<'hir>),");
  signature(hir,"Closure(&'hir Closure<'hir>),");
  const reg=definition(s,"Region","type","rustc_middle::ty::region");
  signature(reg,"pub type Region<'tcx>=IrRegion<TyCtxt<'tcx>>;");
  signature(reg,"pub struct EarlyParamRegion{pub index:u32,pub name:Symbol,}");
  signature(reg,"pub enum LateParamRegionKind{Anon(u32),NamedAnon(u32,Symbol),Named(DefId),ClosureEnv,}");
  const kind=reg.find(["IrRegionKind"])?.owner;
  need(kind?.id==="rustc_type_ir::region_kind"&&["ReLateParam","ReEarlyParam"].every(n=>s.variant(["ty",n])?.owner===kind),"parameter kinds");
  signature(kind,"ReEarlyParam(I::EarlyParamRegion),");
  signature(kind,"ReLateParam(LateParamRegion<I>),");
  const ir=reg.find(["IrRegion"])?.owner;
  signature(ir,"pub struct LateParamRegion<I:Interner>{pub scope:I::DefId,pub kind:I::LateParamRegionKind,}");
  signature(ir,"pub fn kind(self)->RegionKind<I>");
  const type=definition(s,"Ty","struct","rustc_middle::ty");
  const tcx=definition(s,"TyCtxt","struct",type.id+"::context");
  // The region passed to the callback is the interned handle. Equality
  // compares these handles even when distinct regions display alike.
  signature(ir,"pub struct Region<I:Interner>(pub I::InternedRegionKind);");
  const interner=tcx.child("impl_interner");
  signature(interner,"type InternedRegionKind=Interned<'tcx,ty::RegionKind<'tcx>>;");
  need(interner,"region interner");
  const intern=definition(interner,"Interned","struct","rustc_data_structures::intern");
  signature(intern,"impl<'a,T> PartialEq for Interned<'a,T>{#[inline] fn eq(&self,other:&Self)->bool{ptr::eq(self.0,other.0)}}");
  signature(tcx,"pub fn get_impl_future_output_ty(self,ty:Ty<'tcx>)->Option<Ty<'tcx>>");
  signature(type,"pub fn parent(self,id:DefId)->DefId");
  signature(type,"pub fn opt_associated_item(self,def_id:DefId)->Option<AssocItem>");
  signature(type.child("assoc"),"pub fn is_method(&self)->bool");
  signature(type.child("sty"),"pub fn fn_sig(self,tcx:TyCtxt<'tcx>)->PolyFnSig<'tcx>");
  signature(type.child("generics"),"pub fn region_param(&'tcx self,param:ty::EarlyParamRegion,tcx:TyCtxt<'tcx>,)->&'tcx GenericParamDef");
  signature(type.child("fold"),"pub fn liberate_late_bound_regions<T>(self,all_outlive_scope:DefId,value:ty::Binder<'tcx,T>,)->T");
  signature(type.child("visit"),"pub fn collect_referenced_late_bound_regions<T>(self,value:Binder<'tcx,T>,)->FxIndexSet<ty::BoundRegionKind<'tcx>>");
  const middle=type.parent?.(),queries=middle?.child("queries"),map=middle?.child("hir")?.child("map");
  signature(queries,"query generics_of(key:DefId)->&'tcx ty::Generics");
  signature(queries,"query type_of(key:DefId)->ty::EarlyBinder<'tcx,Ty<'tcx>>");
  signature(queries,"query fn_sig(key:DefId)->ty::EarlyBinder<'tcx,ty::PolyFnSig<'tcx>>");
  for(const method of [
    "hir_node_by_def_id(self,id:LocalDefId)->Node<'tcx>",
    "hir_maybe_body_owned_by(self,id:LocalDefId)->Option<&'tcx Body<'tcx>>",
    "hir_body_owner(self,BodyId{hir_id}:BodyId)->HirId",
    "hir_fn_decl_by_hir_id(self,hir_id:HirId)->Option<&'tcx FnDecl<'tcx>>",
    "hir_span(self,hir_id:HirId)->Span",
  ])signature(map,"pub fn "+method);
  const bind=definition(s,"Binder","type",type.id+"::sty");
  const binder=bind.find(["ir","Binder"])?.owner;
  signature(binder,"pub fn instantiate_identity(self)->Unnormalized<I,T>");
  signature(binder,"pub fn map_bound<F,U:TypeVisitable<I>>(self,f:F)->Binder<I,U>");
  signature(binder,"pub fn transpose(self)->Option<Binder<I,T>>");
  signature(binder,"pub enum BoundRegionKind<I:Interner>{Anon,NamedForPrinting(I::Symbol),Named(I::DefId),ClosureEnv,}");
  signature(binder?.parent?.()?.child("unnormalized"),"pub fn skip_norm_wip(self)->T{self.value}");
  const ty=s.variant(["ty","FnDef"])?.owner;
  need(ty?.id==="rustc_type_ir::ty_kind","function type");
  for(const method of ["c_variadic(self)->bool","inputs(self)->I::FnInputTys","output(self)->ty::Binder<I,I::Ty>"])signature(ty,"pub fn "+method);
  definition(s,"TypeFoldable","trait","rustc_type_ir::fold");
  definition(s,"Span","struct","rustc_span::span_encoding");
  need(["Option","Some","None"].every(n=>s.prelude(n))&&!s.find(["assert_eq"]),"parameter prelude");
  const mut=definition(s,"ty::Mutability","enum","rustc_ast_ir");
  signature(ty,"Ref(Region<I>,I::Ty,Mutability),");
  const row=ty.source().items.get("TyKind")?.row;
  need(row,"type variants");
  const tags=parts(row.slice(row.indexOf("{")+1,-1),true).map(r=>typeName(r[0]));
  need(tags.includes("Ref")&&tags.includes("FnDef"),"reference and function kinds");
  const others=tags.filter(t=>t!=="Ref").map(t=>JSON.stringify(t)).join("|");
  ctx.provide(s,"api",`import type { Mutability } from "${ctx.link(mut)}";
import type { Ident } from "${ctx.typeImport(s,["rustc_span","Ident"],true)}";
import type { Span } from "${ctx.typeImport(s,["rustc_span","Span"],true)}";
import { ty as fold, RegionKind, BoundVarIndexKind, TypeFoldable } from "${folding}";
import type { Option } from "@rc2ts/compat";
export { type Option, type bool, Some, None, assert_eq } from "@rc2ts/compat";
export type { Span, TypeFoldable, Ident };
export { slice_prefix as iter } from "@rc2ts/collections";
export { RegionKind, BoundVarIndexKind };
export type DefIndex = number & ${indexBrand(defs.id+"::DefIndex")};
export type CrateNum = number & ${indexBrand(defs.id+"::CrateNum")};
export interface DefId { krate:CrateNum; index:DefIndex; as_local():Option<LocalDefId> }
export interface LocalDefId { local_def_index:DefIndex; to_def_id():DefId }
export type HirId=object & {readonly hir_id:unique symbol};
export type BodyId={hir_id:HirId};
export namespace hir {
    export interface Param { hir_id:HirId; pat:{simple_ident():Option<Ident>} }
    export interface Body { id():BodyId; params:readonly Param[] }
    export interface FnDecl { inputs:readonly {hir_id:HirId}[] }
    export interface FnSig { decl:{output:{span():Span}}; header:{is_async():boolean} }
    export const Node={Expr:"Expr"} as const;
    export const ExprKind={Closure:"Closure"} as const;
}
export namespace ty {
    export const ReEarlyParam=RegionKind.ReEarlyParam;
    export const ReLateParam=RegionKind.ReLateParam;
    export const FnDef="FnDef";
    export type LateParamRegionKind={tag:"Named";def_id:DefId}|{tag:"Anon";index:number}
        |{tag:"NamedAnon";index:number;name:string}|{tag:"ClosureEnv"};
    export const LateParamRegionKind={
        Named(def_id:DefId):LateParamRegionKind{return {tag:"Named",def_id}},
        Anon(index:number):LateParamRegionKind{return {tag:"Anon",index}},
        NamedAnon(index:number,name:string):LateParamRegionKind{return {tag:"NamedAnon",index,name}},
        ClosureEnv():LateParamRegionKind{return {tag:"ClosureEnv"}}
    };
}
export type EarlyParam={index:number;name:string};
export type LateParam={scope:DefId;kind:ty.LateParamRegionKind};
type Data<K extends RegionKind,E,L>={tag:K;early:E;late:L};
export type Kind=Data<RegionKind.ReEarlyParam,EarlyParam,null>|Data<RegionKind.ReLateParam,null,LateParam>
    |{tag:RegionKind.ReBound;index:BoundVarIndexKind;debruijn:fold.DebruijnIndex}
    |Data<Exclude<RegionKind,RegionKind.ReEarlyParam|RegionKind.ReLateParam|RegionKind.ReBound>,null,null>;
function parameter<K extends RegionKind,E,L,J,D>(tag:K,early:E,late:L,index:J,debruijn:D){return {tag,early,late,index,debruijn}}
export const Kind={
    Bound(index:BoundVarIndexKind,debruijn:fold.DebruijnIndex):Kind{return parameter(RegionKind.ReBound,null,null,index,debruijn)},
    Early(value:EarlyParam):Kind{return parameter(RegionKind.ReEarlyParam,value,null,null,null)},
    Late(value:LateParam):Kind{return parameter(RegionKind.ReLateParam,null,value,null,null)},
    Other(tag:Exclude<RegionKind,RegionKind.ReEarlyParam|RegionKind.ReLateParam|RegionKind.ReBound>):Kind{return parameter(tag,null,null,null,null)}
};
export interface Region { kind():Kind }
export interface BoundTy { output():Binder<Ty> }
export interface Binder<T> {
    skip_binder():T;
    map_bound(f:(t:T)=>Option<Ty>):{transpose():Option<Binder<Ty>>};
}
export type Folder=fold.TypeFolder<TyCtxt>;
export interface Ty extends TypeFoldable<TyCtxt,Ty> {
    kind():{tag:${others}}|{tag:"Ref";inner:Ty;mutability:Mutability};
    fn_sig(tcx:TyCtxt):BoundTy;
    has_regions():boolean;
    super_fold_with(folder:Folder):Ty;
}
export interface FnSig { c_variadic():boolean; inputs():readonly Ty[] }
interface EarlyBinder<T> {instantiate_identity():{skip_norm_wip():T}}
export type BoundRegionKind={tag:"Named";def_id:DefId}|{tag:"NamedForPrinting";name:string;def_id:null}|{tag:"Anon"|"ClosureEnv";def_id:null};
function bound<K extends string,I,N>(tag:K,def_id:I,name:N){return {tag,def_id,name}}
export const BoundRegionKind={
    Named(def_id:DefId):BoundRegionKind{return bound("Named",def_id,null)},
    NamedForPrinting(name:string):BoundRegionKind{return bound("NamedForPrinting",null,name)},
    Anon():BoundRegionKind{return bound("Anon",null,null)},
    ClosureEnv():BoundRegionKind{return bound("ClosureEnv",null,null)}
};
export interface TyCtxt {
    readonly Region:Region;
    readonly Ty:Ty;
    readonly Clauses:{has_regions():boolean;super_fold_with(folder:Folder):TyCtxt["Clauses"]};
    readonly Const:{has_regions():boolean;super_fold_with(folder:Folder):TyCtxt["Const"]};
    generics_of(scope:LocalDefId):{region_param(param:EarlyParam,tcx:TyCtxt):{def_id:DefId}};
    parent(id:DefId):DefId;
    hir_node_by_def_id(scope:LocalDefId):{tag:string;kind?:string};
    hir_maybe_body_owned_by(id:LocalDefId):Option<hir.Body>;
    hir_body_owner(id:BodyId):HirId;
    hir_fn_decl_by_hir_id(id:HirId):Option<hir.FnDecl>;
    fn_sig(id:DefId):EarlyBinder<Binder<FnSig>>;
    liberate_late_bound_regions(id:DefId,sig:Binder<FnSig>):FnSig;
    hir_span(id:HirId):Span;
    type_of(scope:LocalDefId):EarlyBinder<Ty>;
    get_impl_future_output_ty(t:Ty):Option<Ty>;
    collect_referenced_late_bound_regions<T extends TypeFoldable<TyCtxt,T>>(t:Binder<T>):readonly BoundRegionKind[];
    opt_associated_item(id:DefId):Option<{is_method():boolean}>;
}
export interface ${receiver} { tcx():TyCtxt; generic_param_scope:LocalDefId }
`);
}
