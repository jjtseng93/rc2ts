import {sameBinding} from "./input-shapes";
import {signature} from "./lint-handler";
import {position,type Domain} from "./query-patterns";
import {variants,type Variant} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {requireShape,type Capture} from "./record-repetitions";
import {need} from "./traversal-model";
import type {Use} from "./use";

function domain(owner:RecordScope|undefined,name:string,path:string,bare=false):Domain{
  const d=owner?.source().items.get(name);
  need(d&&d.row[d.start]==="enum","missing enum "+name);
  const body=d.row.slice(d.row.indexOf("{")+1,-1);
  return {path,variants:variants(body),bare};
}

export function visitorInputs(ctx:RecordIndex,imports:Use[],n:Capture){
  const {scope}=ctx,terms=scope.find([n.builder])?.owner;
  need(terms&&terms.parent?.()===scope.parent?.(),"term provider");
  const sub="super::"+terms.id.split("::").at(-1);
  const names=new Set(["hir::def_id::DefId","hir::def_id::LocalDefId","rustc_hir","rustc_hir::def::DefKind",
    "rustc_middle::ty","rustc_middle::ty::GenericArgKind","rustc_middle::ty::GenericArgs","rustc_middle::ty::Ty",
    "rustc_middle::ty::TyCtxt","rustc_span::bug","rustc_span::span_bug","tracing::debug","tracing::instrument",sub,sub+"::"+n.term]);
  for(const u of imports){
    const key=u.path.join("::");
    need(names.delete(key)&&u.glob===(u.path[0]==="super"),"visitor import "+key);
    if(u.glob)continue;
    need(u.local===(key==="rustc_hir"?"hir":u.path.at(-1)),"visitor alias "+key);
    if(key.startsWith("tracing::")){
      const m=scope.macro(u.path);
      need(m&&m.owner===scope.macro([u.local])?.owner&&m.name===u.local&&
        m.owner.id===(u.local==="debug"?"tracing::macros":"tracing_attributes"),"visitor macro "+key);
    }else if(key==="rustc_hir"){
      need(scope.find(["hir","def","DefKind"])?.owner.id==="rustc_hir::def","HIR alias");
    }else{
      const b=scope.find(u.path);
      need(b&&sameBinding(scope.find([u.local]),b)&&(!key.startsWith("rustc_span::")||
        b.owner.id==="rustc_span::macros"),"visitor binding "+key);
    }
  }
  need(!names.size&&["usize","u32"].every(k=>scope.primitive(k))&&
    ["Some","None","Vec","unimplemented"].every(k=>scope.prelude(k)),"visitor prelude");
  const ts=ctx.load(terms),record=terms.source().items.get(n.builder);
  need(record,"term context");
  requireShape(record.row,`pub(crate) struct @builder<'@a,'@region>{
    pub @tcx:TyCtxt<'@region>,pub arena:&'@a DroplessArena,
    pub @lang:Vec<(LocalDefId,Vec<ty::@param>)>,
    pub @starts:LocalDefIdMap<@index>,pub @terms:Vec<@ptr<'@a>>,
  }`,n);
  need(ts&&ts.includes("export interface "+n.builder+"<T extends TyCtxt = TyCtxt> {")&&
    ts.includes("export type "+n.ptr+" = "+n.term+";")&&ts.includes("export type "+n.index+" = usize;"),"missing term API");
  for(const key of [n.index,n.ptr,n.term])need(scope.find([key])?.owner===terms,"term type "+key);
  for(const key of [n.constant,n.branch]){
    const v=scope.variant([key]);
    need(v?.owner===terms&&v.name===n.term&&v.variant===key,"term variant "+key);
  }
  const tcx=scope.find(["TyCtxt"]),variance=scope.find(["ty",n.param]),ty=tcx?.owner.parent?.();
  need(variance?.owner.id==="rustc_type_ir"&&ty?.id==="rustc_middle::ty"&&tcx&&sameBinding(terms.find(["TyCtxt"]),tcx)&&
    sameBinding(terms.find(["DefKind"]),scope.find(["DefKind"])!)&&sameBinding(terms.find(["LocalDefId"]),scope.find(["LocalDefId"])!),
    "context owner");
  const ir=variance.owner,queries=scope.find(["rustc_middle","queries"])?.owner.child("queries");
  need(sameBinding(scope.find(["ty","GenericArgKind"]),scope.find(["GenericArgKind"])!)&&
    scope.find(["GenericArgs"])?.owner===ty.child("generic_args")&&scope.find(["Ty"])?.owner===ty&&
    scope.find(["DefId"])?.owner===terms.find(["LocalDefId"])?.owner,"visitor type aliases");
  signature(ty,"pub struct Ty<'tcx>(Interned<'tcx,WithCachedTypeInfo<TyKind<'tcx>>>);");
  signature(ty.child("generic_args"),"pub struct GenericArgs<'tcx>(&'tcx GenericArgsUnsized<'tcx>);");
  signature(ty.child("sty"),"pub type PolyFnSig<'tcx> = Binder<'tcx,FnSig<'tcx>>;");
  signature(ty.child("sty"),"pub type TypeAndMut<'tcx> = ir::TypeAndMut<TyCtxt<'tcx>>;");
  signature(ty.child("sty"),"pub struct ParamTy{pub index:u32,pub name:Symbol,}");
  signature(ty.child("region"),"pub struct EarlyParamRegion{pub index:u32,");
  signature(ir.child("ty_kind"),"pub struct TypeAndMut<I:Interner>{pub ty:I::Ty,pub mutbl:Mutability,}");
  signature(ir.child("ty_kind"),"pub fn_sig_kind:FnSigKind<I>,");
  signature(queries,"query type_of(key:DefId)->ty::EarlyBinder<'tcx,Ty<'tcx>>{");
  signature(queries,"query fn_sig(key:DefId)->ty::EarlyBinder<'tcx,ty::PolyFnSig<'tcx>>{");
  signature(queries,"query variances_of(def_id:DefId)->&'tcx[ty::Variance]{");
  signature(queries,"query def_span(def_id:DefId)->Span{");
  signature(ty.child("generics"),"pub fn is_empty(&'tcx self)->bool{self.count()==0}");
  signature(ty.child("print")?.child("pretty"),"pub fn def_path_str(self,def_id:impl IntoQueryKey<DefId>)->String{");
  signature(ty.child("util"),"pub fn expand_free_alias_tys<T:TypeFoldable<TyCtxt<'tcx>>>(self,value:T)->T{");
  signature(ty.child("pattern"),"impl<'tcx> std::ops::Deref for Pattern<'tcx>{type Target=PatternKind<'tcx>;");
  signature(ty.child("adt"),"pub fn all_fields(self)->impl Iterator<Item=&'tcx FieldDef>+Clone{");
  signature(ty.child("adt"),"pub fn did(self)->DefId{");
  signature(ty.child("predicate"),"pub fn principal(&self)->Option<ty::Binder<'tcx,ExistentialTraitRef<'tcx>>>{");
  signature(ty.child("predicate"),"pub fn projection_bounds(&self,)->impl Iterator<Item=ty::Binder<'tcx,ExistentialProjection<'tcx>>>{");
  signature(ty.child("sty"),"pub fn kind(self)->TyKind<'tcx>{");
  signature(ty.child("generic_args"),"pub fn kind(self)->GenericArgKind<'tcx>{");
  signature(ty,"pub fn kind(self)->TermKind<'tcx>{");
  signature(ir.child("sty"),"pub fn kind(self)->RegionKind<I>{");
  signature(ir.child("sty")?.child("consts"),"pub fn kind(self)->ConstKind<I>{");
  signature(ir.child("binder"),"pub fn skip_binder(self)->T{");
  signature(ir.child("binder"),"pub fn instantiate_identity(self)->Unnormalized<I,T>{");
  signature(ir.child("unnormalized"),"pub fn skip_norm_wip(self)->T{");
  signature(ir.child("ty_kind"),"pub fn with(self,hdr:FnHeader<I>)->ty::Binder<I,FnSig<I>>{");
  signature(ir.child("ty_kind"),"pub fn inputs(self)->I::FnInputTys{");
  signature(ir.child("ty_kind"),"pub fn output(self)->I::Ty{");
  const domains=new Map<string,Domain>();
  domains.set("DefKind",domain(scope.find(["DefKind"])?.owner,"DefKind","DefKind",true));
  domains.set("Mutability",domain(scope.find(["hir","Mutability"])?.owner,"Mutability","hir::Mutability",true));
  for(const [name,container,path] of [["TyKind","ty_kind","ty"],["AliasTyKind","ty_kind","ty"],
    ["ConstKind","const_kind","ty::ConstKind"],["PatternKind","pattern","ty::PatternKind"],
    ["TermKind","term_kind","ty::TermKind"],["GenericArgKind","generic_arg","GenericArgKind"],
    ["RegionKind","region_kind","ty"]]){
    const alias=scope.find(["ty",name]);
    need(alias?.kind==="type"&&alias.owner.parent?.()===ty,"missing kind alias "+name);
    const d=domain(ir.child(container),name,path,name==="AliasTyKind");
    if(path==="ty")for(const v of d.variants.keys()){
      const actual=scope.variant(["ty",v]);
      if(actual)need(actual.owner===ir.child(container)&&actual.name===name,"query variant "+v);
      else{
        // A type alias or named-field struct can shadow a glob type while
        // leaving the tuple constructor available in value position.
        const alias=scope.find(["ty",v]);
        need(d.variants.get(v)?.tuple&&alias&&(alias.kind==="type"&&alias.owner===ty.child("sty")||alias.kind==="struct"&&alias.owner.source().items.get(v)?.row.includes("{")),
          "ambiguous variant "+v);
        signature(ty,"pub use rustc_type_ir::*;");
        signature(ir,"pub use "+name+"::*;");
      }
    }
    domains.set(name,d);
  }
  return {domains,variance,terms:ctx.relative(terms)};
}

// Keep the full discriminant domain, including variants matched by a
// wildcard. Only payload positions actually read by this borrower cross
// the boundary as typed input. Opaque positions must not be inspected.
export function payload(index:number,v:Variant){
  const kind=v.tuple![index].join("");
  const t:Record<string,string>={
    "I::Ty":"Ty","Const<I>":"Const","Region<I>":"Region","I::AdtDef":"AdtDef",
    "I::GenericArgs":"GenericArgs","I::Pat":"Pattern","I::PatList":"readonly Pattern[]",
    "Mutability":"Mutability","I::Tys":"readonly Ty[]","I::BoundExistentialPredicates":"Predicates",
    "AliasTy<I>":"{ kind: AliasTyKind; args: GenericArgs }","ty::AliasConst<I>":"{ args: GenericArgs }",
    "I::ParamTy":"{ index: number }","I::EarlyParamRegion":"{ index: number }",
    "UnsafeBinderInner<I>":"Binder<Ty>","ty::Binder<I,FnSigTys<I>>":"{ with(h: FnHeader): PolyFnSig }",
    "FnHeader<I>":"FnHeader"
  };
  return Object.hasOwn(t,kind)?t[kind]:"unknown";
}

export function visitorContract(n:Capture,{domains,terms}:ReturnType<typeof visitorInputs>,writer:string){
  const enums:string[]=[];
  for(const [name,d] of domains){
    if(name==="DefKind")continue;
    const used=new Set<string>(["tag"]);
    const values=[...d.variants].map(([key,v])=>{
      if(d.bare)return JSON.stringify(key);
      let args="";
      if(v.tuple)for(let i=0;i<v.tuple.length;i++){
        const field=position(key,i);
        need(!used.has(field),"duplicate variant field");
        used.add(field);
        args+="; "+field+": "+payload(i,v);
      }
      if(v.fields)for(const f of v.fields.values()){
        need(!used.has(f.name),"duplicate variant field");
        used.add(f.name);
        need(f.type.join("")==="Const<I>","unrecognized pattern field");
        args+="; "+f.name+": Const";
      }
      return "{ tag: "+JSON.stringify(key)+args+" }";
    });
    enums.push("type "+name+" = "+values.join("\n    | ")+";");
  }
  return `import type { TyCtxt as Base, LocalDefId } from "`+terms.replace(/\/([^/]+)$/,"/@$1")+`";
import type { DefId as Id } from "@rc2ts/collections";
import type { `+n.param+` } from "`+writer+`";
export type { LocalDefId };
export interface DefId extends Id { as_local(): LocalDefId|null }
interface Binder<T> { skip_binder(): T }
interface Identity<T> { instantiate_identity(): { skip_norm_wip(): T } }
interface AdtDef { all_fields(): Iterable<{did:DefId}>; did(): DefId }
interface Predicates {
    principal(): Binder<{args:GenericArgs}>|null;
    projection_bounds(): Iterable<Binder<{term:{kind():TermKind}}>>;
}
interface FnHeader { readonly fn_sig_kind: unknown }
export type PolyFnSig = Binder<{ inputs(): readonly Ty[]; output(): Ty }>;
export interface TypeAndMut { ty: Ty; mutbl: Mutability }
export type GenericArgs = readonly { kind(): GenericArgKind }[];
export interface Region { kind(): RegionKind; debug(): string }
export interface Const { kind(): ConstKind }
export interface Ty { kind(): TyKind; display(): string }
export type Pattern = PatternKind;
export interface TyCtxt extends Base {
    readonly arena: { alloc_slice(values: readonly `+n.param+`[]): `+n.param+`[] };
    generics_of(id: LocalDefId|Id): {
        count(): number;
        is_empty(): boolean;
        readonly parent: Id|null;
        readonly own_params: readonly { index: number; kind: "Lifetime"|"Type"|"Const" }[];
    };
    type_of(id: LocalDefId|DefId): Identity<Ty>;
    def_path_str(id: LocalDefId): string;
    def_span(id: LocalDefId): {lo:number};
    fn_sig(id: LocalDefId): Identity<PolyFnSig>;
    variances_of(id: DefId): readonly `+n.param+`[];
    expand_free_alias_tys(ty: Ty): Ty;
}
`+enums.join("\n")+"\n";
}
