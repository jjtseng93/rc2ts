// Project HIR variants from their actual declaration order. The compiler
// context supplies borrowed inputs and the original fallible diagnostics.
// No result is synthesized for nodes outside the caller's match arms.
import {inside,read,type Captures} from "./choice-head";
import {binding} from "./flow-bindings";
import {unitAttribute} from "./lint-find";
import {signature,variantTags} from "./lint-handler";
import {find,same} from "./query-contract";
import {decl} from "./receiver-types";
import {variants} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {need} from "./traversal-model";
import type {Directives} from "./use";

const tags=["ExprKind","ForeignItemKind","ImplItemImplKind","ImplItemKind","ItemKind","Node","TraitItemKind","VariantData"];

function inputKinds(h:RecordScope){
  for(const [tag,payload] of [["Ctor","VariantData"],["ForeignItem","ForeignItem"],["Expr","Expr"],
    ["Item","Item"],["TraitItem","TraitItem"],["ImplItem","ImplItem"]]){
    signature(h,tag+"(&'hir "+payload+"<'hir>),");
  }
  for(const name of ["Item","ImplItem","TraitItem","Expr","ForeignItem"]){
    const d=decl(binding(h,name,"struct"));
    need(d.row.join("").includes("pubkind:"+name+"Kind<'hir>,"),"HIR "+name+" fields");
  }
  for(const name of ["Closure","Impl","FnHeader"]){
    const d=decl(binding(h,name,"struct"));
    need(d.row.join("").includes("pubconstness:Constness,"),"HIR "+name+" constness");
  }
  signature(h,"pub enum Constness{Const{always:bool},NotConst,}");
  signature(h,"pub struct FnSig<'hir>{pub header:FnHeader,");
  signature(h,"Closure(&'hir Closure<'hir>),");
  signature(h,"Impl(Impl<'hir>),");
  signature(h,"Fn{sig:FnSig<'hir>,ident:Ident,");
  signature(h,"pub kind:ImplItemKind<'hir>,pub impl_kind:ImplItemImplKind,");
  signature(h,"Fn(FnSig<'hir>,BodyId),");
  signature(h,"impl<'hir>TraitItem<'hir>{#[inline] pub fn hir_id(&self)->HirId{HirId::make_owner(self.owner_id.def_id)}");
  signature(h,"pub fn is_safe(self)->bool{match self{Self::Unsafe=>false,Self::Safe=>true,}}");
  for(const [name,variant] of [["TraitItemKind","Fn"],["ForeignItemKind","Fn"],["VariantData","Tuple"]]){
    const d=decl(binding(h,name,"enum"));
    const all=variants(d.row.slice(d.row.indexOf("{")+1,-1));
    need(all.get(variant)?.tuple,"expected "+name+"::"+variant);
  }
  return tags.map(name=>variantTags(h,name)).join("\n");
}

function api(s:RecordScope,a:Captures){
  const cx=binding(s,"TyCtxt","struct").owner,q=binding(s,"Providers","struct").owner;
  const ty=cx.parent?.(),map=q.parent?.()?.child("hir")?.child("map");
  need(ty,"type context");
  same(q,"DefId",find(s,"DefId"));
  signature(q,"query "+a.policy[0]+"(key:DefId)->hir::Constness{");
  signature(q,"query "+a.promote[0]+"(key:DefId)->bool{");
  signature(q,"query trait_def(key:DefId)->&'tcx ty::TraitDef{");
  signature(q,"query impl_trait_header(impl_id:DefId)->ty::ImplTraitHeader<'tcx>{");
  signature(q,"query fn_sig(key:DefId)->ty::EarlyBinder<'tcx,ty::PolyFnSig<'tcx>>{");
  signature(q,"query lookup_const_stability(def_id:DefId)->Option<rustc_attr_ir::ConstStability>{");
  signature(q,"query def_kind(def_id:DefId)->DefKind{");
  signature(q,"query def_span(def_id:DefId)->Span{");
  signature(map,"pub fn hir_node_by_def_id(self,id:LocalDefId)->Node<'tcx>{");
  signature(map,"pub fn hir_body_const_context(self,local_def_id:LocalDefId)->Option<ConstContext>{");
  signature(cx,"pub fn dcx(self)->DiagCtxtHandle<'tcx>{");
  const diag=find(cx,"DiagCtxtHandle").owner;
  signature(diag,"pub fn span_err(self,span:impl Into<MultiSpan>,msg:impl Into<DiagMessage>,)->ErrorGuaranteed{");
  signature(diag,"pub fn span_bug(self,span:impl Into<MultiSpan>,msg:impl Into<Cow<'static,str>>)->!{");
  signature(ty,"pub fn local_parent(self,id:impl Into<LocalDefId>)->LocalDefId{");
  signature(ty,"pub fn is_const_fn(self,def_id:impl IntoQueryKey<DefId>)->bool{");
  signature(ty,"impl<'tcx>rustc_attr_ir::HasAttrs<'tcx,TyCtxt<'tcx>>for hir::HirId{fn get_attrs(self,tcx:&TyCtxt<'tcx>)->&'tcx [rustc_attr_ir::Attribute]{tcx.hir_attrs(self)}");
  signature(find(ty,"TraitDef").owner,"pub constness:hir::Constness,");
  signature(find(ty,"ImplTraitHeader").owner,"pub constness:hir::Constness,");
  signature(find(q,"rustc_attr_ir::ConstStability").owner,"pub struct ConstStability{pub level:StabilityLevel,pub feature:Symbol,pub promotable:bool,");
  const early=find(ty,"EarlyBinder").owner;
  signature(early,"pub type EarlyBinder<'tcx,T>=ir::EarlyBinder<TyCtxt<'tcx>,T>;");
  signature(early,"pub type PolyFnSig<'tcx>=Binder<'tcx,FnSig<'tcx>>;");
  signature(find(early,"ir::EarlyBinder").owner,"pub fn skip_binder(self)->T{self.value}");
  signature(find(early,"ir::FnSig").owner,"pub fn safety(self)->I::Safety{self.skip_binder().safety()}");
}

export function functionPolicyInputs(ctx:RecordIndex,d:Directives,a:Captures){
  const s=ctx.scope,h=binding(s,"Node","enum").owner;
  const names=new Set(["find_attr","DefId","LocalDefId","Providers","TyCtxt","Constness","Item","ImplItem","TraitItem",...tags]);
  for(const u of d.uses){
    need(!u.vis&&!u.glob&&!u.extern&&u.local===u.path.at(-1)&&names.delete(u.local),"function policy imports");
    if(u.local==="find_attr")need(s.macro(u.path)?.owner===s.macro(["find_attr"])?.owner,"attribute import");
    else same(s,u.path.join("::"),find(s,u.local));
  }
  need(!names.size&&!d.modules.length&&["Some","None","assert","format","cfg"].every(k=>s.prelude(k)),"function policy prelude");
  for(const id of ["Constness","Item","ImplItem","TraitItem",...tags])same(h,id,find(s,id));
  api(s,a);
  const enums=inputKinds(h);
  const args=inside(a.attr,"(");
  read(args,"@cx,@ti.hir_id(),RustcNonConstTraitMethod",a);
  const tag=unitAttribute(s,"find_attr",args,a.cx[0],a.ti[0]+".hir_id()","RustcNonConstTraitMethod");
  return ctx.provide(s,"imports",`import type { DefId, HirId } from "@rc2ts/collections";
import type { has_list_attr } from "@rc2ts/compat";
export type { DefId };
export type LocalDefId = { readonly local_def_index: number };
type Span = { readonly lo: number; readonly hi: number };
type Attrs = Parameters<typeof has_list_attr>[0];
export const RustcNonConstTraitMethod = ${tag};
${enums}
export type Constness = { readonly tag: "Const"; readonly always: boolean } | { readonly tag: "NotConst" };
type Constant = { readonly constness: Constness };
type FnSig = { readonly header: Constant };
export interface Item {
    readonly kind: { tag: ItemKind.Impl; impl_: Constant } | { tag: ItemKind.Fn; sig: FnSig }
        | { tag: Exclude<ItemKind,ItemKind.Impl | ItemKind.Fn> };
}
export interface ImplItem {
    readonly impl_kind: { tag: ImplItemImplKind };
    readonly kind: { tag: ImplItemKind.Fn; sig: FnSig } | { tag: Exclude<ImplItemKind,ImplItemKind.Fn> };
}
export interface TraitItem {
    readonly kind: { tag: TraitItemKind };
    hir_id(): HirId & { get_attrs(tcx: TyCtxt): Attrs };
}
interface Debug { debug(pretty: boolean): string }
type Expr = { kind: { tag: ExprKind.Closure; c: Constant } | { tag: Exclude<ExprKind,ExprKind.Closure> } };
type Input = Debug & (
    { tag: Node.Ctor; data: { tag: VariantData } }
    | { tag: Node.ForeignItem; foreign_item: { kind: { tag: ForeignItemKind } } }
    | { tag: Node.Expr; e: Expr } | { tag: Node.Item; item: Item }
    | { tag: Node.ImplItem; impl_item: ImplItem } | { tag: Node.TraitItem; trait_item: TraitItem }
    | { tag: Exclude<Node,Node.Ctor | Node.ForeignItem | Node.Expr | Node.Item | Node.ImplItem | Node.TraitItem> }
);
export interface TyCtxt {
    hir_node_by_def_id(id: LocalDefId): Input;
    local_parent(id: LocalDefId): LocalDefId;
    hir_body_const_context(parent: LocalDefId): object | number | null;
    def_span(id: LocalDefId): Span;
    def_kind(id: LocalDefId): Debug;
    impl_trait_header(id: LocalDefId): Constant;
    trait_def(id: LocalDefId): Constant;
    ${a.policy[0]}(id: LocalDefId): Constness;
    is_const_fn(id: DefId): boolean;
    lookup_const_stability(id: DefId): { readonly promotable: boolean } | null;
    fn_sig(id: DefId): { skip_binder(): { safety(): { is_safe(): boolean } } };
    dcx(): {
        span_err(span: Span, message: string): void;
        span_bug(span: Span, message: string): never;
    };
}
export interface Providers {
    ${a.policy[0]}(tcx: TyCtxt, id: LocalDefId): Constness;
    ${a.promote[0]}(tcx: TyCtxt, id: DefId): boolean;
}
`);
}
