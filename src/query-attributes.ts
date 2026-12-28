// Shared signatures for iteration over HIR owners. The owner supplies
// HasAttrs, and the context supplies the query and diagnostic methods.
import {sameBinding} from "./input-shapes";
import {signature} from "./lint-handler";
import type {RecordScope} from "./record-index";
import {need} from "./traversal-model";

export function ownerQueries(scope:RecordScope){
  const ty=scope.find(["TyCtxt"]),hir=scope.find(["rustc_hir","ItemId"]),ns=ty?.owner.parent?.(),
    map=scope.find(["rustc_middle","hir","map"])?.owner.child("map"),
    queries=scope.find(["rustc_middle","queries"])?.owner.child("queries"),
    errors=ty?.owner.find(["DiagCtxtHandle"]),diag=errors?.owner.find(["Diag"]);
  need(ty?.owner.id==="rustc_middle::ty::context"&&ns?.id==="rustc_middle::ty"&&
    hir?.owner.id==="rustc_hir::hir"&&map&&sameBinding(map.find(["ItemId"]),hir)&&
    queries?.id==="rustc_middle::queries"&&errors?.owner.id==="rustc_errors"&&
    diag?.owner.id==="rustc_errors::diagnostic","HIR query types");
  signature(map,"pub fn hir_free_items(self)->impl Iterator<Item=ItemId>{");
  signature(hir.owner,"pub struct ItemId {pub owner_id:OwnerId,}");
  signature(ns,"impl<'tcx> rustc_attr_ir::HasAttrs<'tcx, TyCtxt<'tcx>> for hir::OwnerId {"+
    "fn get_attrs(self,tcx:&TyCtxt<'tcx>)->&'tcx [rustc_attr_ir::Attribute]{");
  signature(ty.owner,"pub fn dcx(self)->DiagCtxtHandle<'tcx>{");
  signature(errors.owner,"pub fn struct_span_err(self,span:impl Into<MultiSpan>,msg:impl Into<DiagMessage>,)->Diag<'a>{");
  signature(diag.owner,"pub fn note(&mut self,msg:impl Into<DiagMessage>)->&mut Self{");
  signature(diag.owner,"pub fn emit(mut self){");
  signature(queries,"query def_span(def_id:DefId)->Span{");
  return {queries,ns};
}
