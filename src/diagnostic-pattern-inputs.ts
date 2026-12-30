// Only expose fields and methods read by the diagnostic. The match
// context, MIR types and spans retain their upstream generic identities.
import {definition} from "./expansion-bridge";
import {signature,variantTags} from "./lint-handler";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";

export function patternInputs(ctx:RecordIndex){
  const s=ctx.scope,ty=definition(s,"Ty","struct","rustc_middle::ty");
  const root=ty.parent?.(),adt=ty.child("adt"),tcx=ty.child("context");
  const pat=definition(s,"RustcPatCtxt","struct","rustc_pattern_analysis::rustc");
  const ctor=s.variant(["ty","Adt"]),ref=s.variant(["ty","Ref"]);
  need(ctor?.name==="TyKind"&&ctor.variant==="Adt"&&ctor.owner.id==="rustc_type_ir::ty_kind"&&
    ref?.name==="TyKind"&&ref.variant==="Ref"&&ref.owner===ctor.owner,"invalid TyKind imports");
  signature(ctor.owner,"Adt(I::AdtDef,I::GenericArgs),");
  signature(ctor.owner,"Ref(Region<I>,I::Ty,Mutability),");
  signature(ty.child("sty"),"pub type TyKind<'tcx>=ir::TyKind<TyCtxt<'tcx>>;");
  signature(ty.child("sty"),"pub fn kind(self)->TyKind<'tcx>");
  signature(ty.child("util"),"pub fn peel_refs(self)->Ty<'tcx>");
  signature(ty.child("inhabitedness"),"pub fn is_inhabited_from(self,tcx:TyCtxt<'tcx>,module:LocalModId,typing_env:ty::TypingEnv<'tcx>,)->bool");
  signature(adt,"pub fn did(self)->DefId");
  signature(adt,"pub fn variant_list_has_applicable_non_exhaustive(self)->bool");
  signature(pat,"pub struct RustcPatCtxt<'p,'tcx:'p>{pub tcx:TyCtxt<'tcx>,");
  signature(pat,"pub module:LocalModId,pub typing_env:ty::TypingEnv<'tcx>,");
  definition(pat,"LocalModId","struct","rustc_span::def_id");
  definition(pat,"TyCtxt","struct","rustc_middle::ty::context");
  signature(root?.child("hir")?.child("map"),"pub fn hir_get_if_local(self,id:DefId)->Option<Node<'tcx>>");
  signature(definition(s,"rustc_hir::Node","enum","rustc_hir::hir"),"pub fn ident(&self)->Option<Ident>");
  signature(definition(s,"Ident","struct","rustc_span::symbol"),"pub span:Span,");
  signature(root?.child("queries"),"query def_span(def_id:DefId)->Span");
  signature(tcx,"impl<'tcx> Deref for TyCtxt<'tcx>{type Target=&'tcx GlobalCtxt<'tcx>;#[inline(always)]fn deref(&self)->&Self::Target{&self.gcx}}");
  signature(tcx,"pub sess:&'tcx Session,");
  need(tcx,"missing context");
  const sess=definition(tcx,"Session","struct","rustc_session::session");
  signature(sess,"pub fn source_map(&self)->&SourceMap");
  signature(definition(sess,"SourceMap","struct","rustc_span::source_map"),"pub fn indentation_before(&self,sp:Span)->Option<String>");
  const input=(path:string)=>"import("+JSON.stringify(ctx.typeImport(s,path.split("::"),true))+")."+path.split("::").at(-1);
  return [
    variantTags(ctor.owner,ctor.name,"ty"),
    "type LocalModId = "+input("rustc_span::def_id::LocalModId")+";",
    "type DefId = "+input("rustc_span::def_id::DefId")+";",
    "type TypingEnv<L> = "+input("rustc_middle::ty::TypingEnv")+"<L>;",
    "type AdtDef<L> = "+input("rustc_middle::ty::AdtDef")+"<L> & {",
    "    did(): DefId;",
    "    variant_list_has_applicable_non_exhaustive(): boolean;",
    "};",
    "type Node<L> = "+input("rustc_hir::Node")+"<L> & { ident(): { readonly span: Span } | null };",
    "type TyKind<L> = { tag: ty.Adt; v0: AdtDef<L> } | { tag: ty.Ref; v1: Ty<L> } |",
    "    { tag: Exclude<ty, ty.Adt | ty.Ref> };",
    "interface PatternTy<L> {",
    "    peel_refs(): Ty<L>;",
    "    kind(): TyKind<L>;",
    "    is_inhabited_from(tcx: TyCtxt<L>, module: LocalModId, env: TypingEnv<L>): boolean;",
    "}",
    "type TyCtxt<L> = "+input("rustc_middle::ty::TyCtxt")+"<L> & {",
    "    hir_get_if_local(id: DefId): Node<L> | null;",
    "    def_span(id: DefId): Span;",
    "    deref(): { readonly sess: { source_map(): { indentation_before(sp: Span): string | null } } };",
    "};",
    "export type RustcPatCtxt<P, L extends P> = "+input("rustc_pattern_analysis::rustc::RustcPatCtxt")+"<P, L> & {",
    "    readonly tcx: TyCtxt<L>;",
    "    readonly module: LocalModId;",
    "    readonly typing_env: TypingEnv<L>;",
    "};",
  ];
}
