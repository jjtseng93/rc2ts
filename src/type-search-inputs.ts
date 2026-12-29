import {definition} from "./expansion-bridge";
import {hirTypeWalk} from "./hir-type-walk";
import {indexBrand} from "./index-type";
import {signature,variantTags} from "./lint-handler";
import type {RecordIndex} from "./record-index";
import {binderDepth} from "./region-folder";
import {need} from "./traversal-model";

export function typeSearchInputs(ctx:RecordIndex,checked:boolean){
  const s=ctx.scope;
  const v=definition(s,"Visitor","trait","rustc_hir::intravisit");
  const hir=definition(s,"hir::Ty","struct","rustc_hir::hir");
  definition(s,"hir::Lifetime","struct",hir.id);
  definition(s,"AmbigArg","enum",hir.id);
  definition(s,"hir::FnSig","struct",hir.id);
  definition(s,"intravisit::walk_ty","fn",v.id);
  signature(hir,"pub fn fn_sig(self)->Option<&'hir FnSig<'hir>>");
  signature(hir,"pub inputs:&'hir [Ty<'hir>],");
  const filter=definition(s,"nested_filter::OnlyBodies","struct","rustc_middle::hir::nested_filter");
  signature(filter,"impl<'tcx> NestedFilter<'tcx> for OnlyBodies{type MaybeTyCtxt=TyCtxt<'tcx>;const INTER:bool=false;const INTRA:bool=true;}");
  signature(v,"type MaybeTyCtxt:HirTyCtxt<'v>=<Self::NestedFilter as NestedFilter<'v>>::MaybeTyCtxt;");
  const rbv=definition(s,"rbv::ResolvedArg","enum","rustc_middle::middle::resolve_bound_vars");
  signature(rbv,"pub enum ResolvedArg{StaticLifetime,EarlyBound(LocalDefId),LateBound(ty::DebruijnIndex,u32,LocalDefId),Free(LocalDefId,LocalDefId),Error(ErrorGuaranteed),}");
  const tcx=definition(s,"TyCtxt","struct","rustc_middle::ty::context");
  signature(tcx,"pub fn named_bound_var(self,id:HirId)->Option<resolve_bound_vars::ResolvedArg>");
  signature(tcx,"pub fn is_suitable_region(self,generic_param_scope:LocalDefId,mut region:Region<'tcx>,)->Option<FreeRegionInfo>");
  signature(tcx,"pub struct FreeRegionInfo{pub scope:LocalDefId,pub region_def_id:DefId,pub is_impl_item:bool,}");
  signature(filter.parent?.()?.child("map"),"pub fn hir_node_by_def_id(self,id:LocalDefId)->Node<'tcx>");
  definition(s,"Region","type","rustc_middle::ty::region");
  const root=definition(s,"ty::DebruijnIndex","struct","rustc_type_ir");
  const defs=definition(s,"DefId","struct","rustc_span::def_id");
  definition(s,"LocalDefId","struct",defs.id);
  signature(defs,"pub index:DefIndex,pub krate:CrateNum,");
  signature(defs,"pub fn to_def_id(self)->DefId");
  need(defs.find(["DefIndex"])?.indexType&&defs.find(["CrateNum"])?.indexType,"definition index types");
  const flow=s.find(["ControlFlow"]);
  need(flow?.kind==="enum"&&flow.name==="ControlFlow"&&flow.owner.id==="core::ops::control_flow","core control flow");
  need(["Option","None","Some"].every(n=>s.prelude(n)),"search prelude");
  const {walk,api}=hirTypeWalk(ctx,v,hir);
  const depth=binderDepth(ctx,root,checked);
  const resolved=ctx.provide(rbv,"resolution",variantTags(rbv,"ResolvedArg")+"\n");
  return ctx.provide(s,"api",`import * as rbv from "${resolved}";
export {rbv};
import type {Option} from "@rc2ts/compat";
import * as nodes from "${api}";
import type * as nested_filter from "${ctx.link(filter)}";
import {DebruijnIndex as Index} from "${depth}";
import type {ControlFlow as Flow} from "@rc2ts/compat";
export {ControlFlow,type Option} from "@rc2ts/compat";
export {slice_iter as iter} from "@rc2ts/collections";
export {debug} from "@rc2ts/host";
export * as intravisit from "${walk}";
export type {nested_filter};

export type DefIndex=number & ${indexBrand(defs.id+"::DefIndex")};
export type CrateNum=number & ${indexBrand(defs.id+"::CrateNum")};
export interface DefId{index:DefIndex;krate:CrateNum}
export interface LocalDefId{local_def_index:DefIndex;to_def_id():DefId}
export function eq(a:DefId,b:DefId){return a.index===b.index&&a.krate===b.krate}
export type AmbigArg=never;
export namespace hir{
    export const TyKind=nodes.TyKind;
    export type Ty<T,U=[]>=[U] extends [AmbigArg]?nodes.Ty:nodes.TypeNode;
    export type Lifetime=nodes.Lifetime;
    export type FnSig<T>=nodes.FnSig;
}
export namespace ty{export type DebruijnIndex=Index}
export const ty={
    get INNERMOST(){return Index.from_u32(0)},
    copy(index:Index){return Index.from_u32(index.as_u32())},
};
export type Resolution=
    |{tag:rbv.ResolvedArg.StaticLifetime|rbv.ResolvedArg.Free|rbv.ResolvedArg.Error}
    |{tag:rbv.ResolvedArg.EarlyBound;id:LocalDefId}
    |{tag:rbv.ResolvedArg.LateBound;debruijn_index:Index;id:LocalDefId};
export type Region<T>={kind():object};
export interface FreeRegionInfo{scope:LocalDefId;region_def_id:DefId;is_impl_item:boolean}
export interface TyCtxt<T>{
    readonly intravisit:nodes.Walk;
    named_bound_var(id:nodes.HirId):Option<Resolution>;
    is_suitable_region(scope:LocalDefId,region:Region<T>):Option<FreeRegionInfo>;
    hir_node_by_def_id(scope:LocalDefId):{fn_sig():Option<hir.FnSig<T>>};
}
export abstract class Visitor<T,B extends {}|null> extends nodes.Visitor<B>{
    abstract readonly Result:Flow<B>;
    abstract readonly NestedFilter:typeof nested_filter.OnlyBodies;
    declare MaybeTyCtxt:TyCtxt<T>;
}
`);
}
