// DefKind is a real discriminant, while payloads come from the supplied
// compiler context. Preserve the early binder/unnormalized boundaries,
// the types of the zipped iterators, and the borrowed generic-argument view.
import {read} from "./choice-head";
import {binding} from "./flow-bindings";
import {signature,variantTags} from "./lint-handler";
import {entries,find,same} from "./query-contract";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import {typeVisitor} from "./type-visitation";
import type {Directives} from "./use";

const quote=(x:string)=>JSON.stringify(x);
export function spannedInputs(ctx:RecordIndex,d:Directives){
  const s=ctx.scope,names=new Set(["DefKind","LocalDefId","ty","TyCtxt","TypeVisitable","Unnormalized","VisitorResult",
    "try_visit","Span","span_bug","instrument","trace"]);
  for(const u of d.uses){
    need(!u.vis&&!u.extern&&!u.glob&&u.path.at(-1)===u.local&&names.delete(u.local),"spanned walk import");
    const p=u.path.join("::");
    if(u.local==="instrument"||u.local==="trace"){
      const origin=s.macro([u.local])?.owner;
      need(p==="tracing::"+u.local&&origin?.registry?.startsWith(u.local==="trace"?"tracing-":"tracing-attributes-"),"tracing "+u.local);
    }else same(s,p,binding(s,u.local));
  }
  need(!names.size&&!d.modules.length&&s.prelude("Some")&&s.macro(["span_bug"])?.owner.id==="rustc_span::macros","spanned walk imports");
  const result=binding(s,"VisitorResult","trait").owner,mac=s.macro(["try_visit"]);
  need(mac?.owner===result&&ctx.load(result)?.includes("export interface VisitorResult<"),"translated visitor result");
  const expanded=s.expand(["try_visit"],["visitor",".","visit","(","span",",","value",")"]);
  need(expanded,"visit expansion");
  const e=read(expanded,`match @@origin::visit::VisitorResult::branch(visitor.visit(span,value)){
    core::ops::ControlFlow::Continue(())=>(),
    #[allow(unreachable_code)]core::ops::ControlFlow::Break(@residual)=>{
      return @@origin::visit::VisitorResult::from_residual(@residual);
    }
  }`);
  need(e.origin[0]==="$crate:"+result.parent?.()?.id,"visitor result crate");
  const kind=binding(s,"DefKind","enum"),id=binding(s,"LocalDefId","struct"),tcx=binding(s,"TyCtxt","struct");
  const ty=find(s,"ty::Ty").owner,root=ty.parent?.(),queries=root?.child("queries"),map=root?.child("hir")?.child("map");
  need(queries&&map&&tcx.owner.parent?.()===ty,"type queries");
  same(queries,"DefKind",kind);same(queries,"Span",binding(s,"Span","struct"));
  same(map,"LocalDefId",id);
  signature(map,"pub fn hir_node_by_def_id(self,id:LocalDefId)->Node<'tcx>");
  for(const m of [
    "def_kind(def_id:DefId)->DefKind","type_of(key:DefId)->ty::EarlyBinder<'tcx,Ty<'tcx>>",
    "explicit_clauses_of(key:DefId)->ty::GenericClauses<'tcx>","fn_sig(key:DefId)->ty::EarlyBinder<'tcx,ty::PolyFnSig<'tcx>>",
    "anon_const_kind(def_id:DefId)->ty::AnonConstKind","explicit_item_bounds(key:DefId)->ty::EarlyBinder<'tcx,&'tcx[(ty::Clause<'tcx>,Span)]>",
    "def_ident_span(def_id:DefId)->Option<Span>","def_span(def_id:DefId)->Span"
  ])signature(queries,"query "+m+"{");
  const hir=binding(map,"Node","enum").owner;
  for(const text of ["pub fn ty(self)->Option<&'hir Ty<'hir>>","pub fn fn_decl(self)->Option<&'hir FnDecl<'hir>>",
    "pub fn is_suggestable_infer_ty(&self)->bool","pub fn is_suggestable_infer_ty(&self)->Option<&'hir Ty<'hir>>",
    "pub inputs:&'hir [Ty<'hir>],pub output:FnRetTy<'hir>,","pub fn span(&self)->Span",
    "expect_item,&'hir Item<'hir>,Node::Item(n),n;","expect_impl,&Impl<'hir>,ItemKind::Impl(imp),imp;",
    "pub of_trait:Option<&'hir TraitImplHeader<'hir>>,","pub trait_ref:TraitRef<'hir>,","pub path:&'hir Path<'hir>,"])
    signature(hir,text);
  const sty=binding(s,"Unnormalized").owner,binder=find(sty,"ir::Binder").owner;
  for(const name of ["Binder","EarlyBinder","Unnormalized"])signature(sty,"pub type "+name+"<'tcx,T>=ir::"+name+"<TyCtxt<'tcx>,T>;");
  for(const text of ["pub fn instantiate_identity(self)->Unnormalized<I,T>","pub fn iter_identity_copied(self)->IterIdentityCopied<I,Iter>",
    "pub fn map_bound<F,U:TypeVisitable<I>>(self,f:F)->Binder<I,U>","pub fn iter(self)->impl Iterator<Item=Binder<I,T::Item>>"])
    signature(binder,text);
  signature(find(sty,"ir::Unnormalized").owner,"pub fn skip_norm_wip(self)->T");
  signature(ty,"pub fn impl_trait_ref(self,def_id:impl IntoQueryKey<DefId>,)->ty::EarlyBinder<'tcx,ty::TraitRef<'tcx>>");
  signature(ty,"type Item=(Unnormalized<'tcx,Clause<'tcx>>,Span);");
  signature(ty,"pub struct FieldDef{pub did:DefId,");
  signature(ty,"pub fn ty(&self,tcx:TyCtxt<'tcx>,args:GenericArgs<'tcx>)->Unnormalized<'tcx,Ty<'tcx>>");
  signature(find(s,"ty::GenericClauses").owner,"pub fn instantiate_identity(self,tcx:TyCtxt<'tcx>)->InstantiatedClauses<'tcx>");
  signature(find(s,"ty::GenericArgs").owner,"pub fn as_slice(&self)->&[GenericArg<'tcx>]");
  signature(find(s,"ty::AdtDef").owner,"pub fn all_fields(self)->impl Iterator<Item=&'tcx FieldDef>+Clone");
  const tyKind=find(sty,"ir::TyKind"),adt=s.variant(["ty","Adt"]);
  need(adt?.owner===tyKind.owner&&adt.variant==="Adt","ADT discriminant");
  for(const text of ["pub fn inputs(self)->ty::Binder<I,I::FnInputTys>","pub fn output(self)->ty::Binder<I,I::Ty>",
    "Adt(I::AdtDef,I::GenericArgs),","impl<I:Interner>fmt::Debug for TyKind<I>"])signature(tyKind.owner,text);
  signature(sty,"pub fn kind(self)->TyKind<'tcx>");
  signature(kind.owner,"Impl{of_trait:bool,},");
  need(kind.owner.source().items.get(kind.name)?.attrs.some(a=>a[0]==="derive"&&a.includes("Debug")),"definition debug");
  const anon=find(s,"ty::AnonConstKind"),kinds=entries(kind);
  const visitor=typeVisitor(ctx,binding(s,"TypeVisitable","trait").owner);
  const tags=ctx.provide(kind.owner,kind.name,variantTags(kind.owner,kind.name)+"\n");
  const resultPath=ctx.link(result);
  const spec=ctx.inputs(s,`import type {DefKind} from ${quote(tags)};
import type {TypeSuperVisitable,TypeVisitable} from ${quote(visitor.spec)};
export interface Context<L>{
    readonly Ty:TypeSuperVisitable<Context<L>>;
    readonly Clauses:TypeSuperVisitable<Context<L>>;
    readonly ErrorGuaranteed:unknown;
}
type Value<L>=TypeVisitable<Context<L>>;
export interface Span {readonly lo:number;readonly hi:number}
export type LocalDefId = {readonly local_def_index:number};
type DefId = {readonly krate:number;readonly index:number};
type Option<T>={unwrap():T;is_some():boolean};
type Kind = {debug():string}&({tag:DefKind.Impl;of_trait:boolean}|{tag:Exclude<DefKind,DefKind.Impl>});
interface Unnormalized<T>{skip_norm_wip():T}
interface EarlyBinder<T>{instantiate_identity():Unnormalized<T>}
interface GenericArgs<L>{as_slice():{len():number;slice(start:number):Value<L>}}
interface Ty<L> extends Value<L>{
    kind():{debug(pretty:boolean):string}&(
        {tag:"Adt";args:GenericArgs<L>;def:{all_fields():Iterable<{did:DefId;ty(tcx:TyCtxt<L>,args:GenericArgs<L>):Value<L>}>}}
        |{tag:${[...entries(tyKind).keys()].filter(t=>t!=="Adt").map(quote).join("|")}}
    );
}
interface Input<L>{map_bound(f:(ty:Ty<L>)=>Ty<L>):Value<L>}
interface Signature<L>{output():Value<L>;inputs():{iter():Iterator<Input<L>>}}
interface HirTy{span:Span;is_suggestable_infer_ty():boolean}
interface HirNode{
    ty():HirTy|null;
    fn_decl():Option<{output:{span():Span;is_suggestable_infer_ty():Option<HirTy>};inputs:readonly HirTy[]}>;
    expect_item():{expect_impl():{of_trait:Option<{trait_ref:{path:{span:Span}}}>}};
}
export interface TyCtxt<L>{
    def_kind(id:LocalDefId):Kind;
    hir_node_by_def_id(id:LocalDefId):HirNode;
    type_of(id:LocalDefId):EarlyBinder<Ty<L>>;
    explicit_clauses_of(id:LocalDefId):{instantiate_identity(tcx:TyCtxt<L>):Iterable<[Unnormalized<Value<L>>,Span]>};
    fn_sig(id:LocalDefId):EarlyBinder<Signature<L>>;
    anon_const_kind(id:LocalDefId):${[...entries(anon).keys()].map(quote).join("|")};
    explicit_item_bounds(id:LocalDefId):{iter_identity_copied():Iterable<Unnormalized<[Value<L>,Span]>>};
    def_ident_span(id:LocalDefId|DefId):Option<Span>;
    def_span(id:LocalDefId):Span;
    impl_trait_ref(id:LocalDefId):EarlyBinder<{args:GenericArgs<L>}>;
}
`);
  return {spec,tags,kinds,anon:entries(anon),resultPath,visitable:visitor.spec};
}
