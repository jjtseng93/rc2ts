// Concrete type visitors get their folded values from the type context.
// Project input fields and query signatures, including the equality
// required by a caller-supplied trait reference.
import {binding} from "./flow-bindings";
import {signature} from "./lint-handler";
import {entries,find,same} from "./query-contract";
import type {RecordIndex} from "./record-index";
import {visitorKinds} from "./region-inputs";
import {need} from "./traversal-model";
import {typeVisitor} from "./type-visitation";
import type {Directives} from "./use";

const quote=(x:string)=>JSON.stringify(x);
export function argVisitor(ctx:RecordIndex,d:Directives,types:string[]){
  const s=ctx.scope,names=new Set(["FxHashSet","ty","Ty","TyCtxt","TypeFoldable","TypeSuperVisitable","TypeVisitor","Span","bug","debug"]);
  for(const u of d.uses){
    need(!u.vis&&!u.glob&&!u.extern&&u.path.at(-1)===u.local&&names.delete(u.local),"visitor use");
    const p=u.path.join("::");
    if(u.local==="FxHashSet"){
      const b=s.find([u.local]);
      need(p==="rustc_data_structures::fx::FxHashSet"&&(b?.owner.registry?.startsWith("rustc-hash-")||
        b?.external==="rustc_hash::FxHashSet"),"type set");
    }else if(u.local==="debug"){
      need(p==="tracing::debug"&&s.macro(["debug"])?.owner.registry?.startsWith("tracing-"),"debug events");
    }else same(s,p,binding(s,u.local));
  }
  need(!names.size&&!d.modules.length&&s.macro(["bug"])?.owner.id==="rustc_span::macros"&&
    ["Option","Some","None","Vec","From","vec"].every(k=>s.prelude(k))&&s.primitive("u32")&&s.primitive("bool"),"type visitor imports");
  const {k,r,tags,regions,ty}=visitorKinds(ctx),visit=binding(s,"TypeVisitor","trait").owner;
  need(binding(s,"TypeSuperVisitable","trait").owner===visit,"visitable");
  const fold=binding(s,"TypeFoldable","trait").owner,tcx=binding(s,"TyCtxt","struct"),interner=tcx.owner.child("impl_interner");
  signature(fold,"pub trait TypeFoldable<I:Interner>:TypeVisitable<I>+Clone{");
  signature(ty.child("util"),"pub fn expand_free_alias_tys<T:TypeFoldable<TyCtxt<'tcx>>>(self,value:T)->T");
  signature(k.owner,"Param(I::ParamTy),");
  signature(r.owner,"ReEarlyParam(I::EarlyParamRegion),");
  signature(find(find(s,"ty::Region").owner,"IrRegion").owner,"pub fn kind(self)->RegionKind<I>");
  const alias=find(s,"ty::ConstKind").owner,ck=find(alias,"ir::ConstKind");
  signature(alias,"pub type ConstKind<'tcx>=ir::ConstKind<TyCtxt<'tcx>>;");
  signature(alias,"pub type Const<'tcx>=ir::Const<TyCtxt<'tcx>>;");
  signature(find(alias,"ir::Const").owner,"pub fn kind(self)->ConstKind<I>");
  signature(ck.owner,"Param(I::ParamConst),");
  signature(ck.owner,"Alias(ty::IsRigid,ty::AliasConst<I>),");
  for(const [e,name] of [[k,"Param"],[r,"ReEarlyParam"]] as const){
    const v=s.variant(["ty",name]);
    need(v?.owner===e.owner&&v.name===e.name&&v.variant===name,"parameter variant "+name);
  }
  need(new Set(types).size===3&&["ParamTy","EarlyParamRegion","ParamConst"].every(name=>types.includes(name)),"parameter conversions");
  for(const t of types){
    signature(find(s,"ty::"+t).owner,"pub struct "+t+"{pub index:u32,");
    signature(interner,"type "+t+"="+(t==="ParamTy"?"":"ty::")+t+";");
  }
  const span=binding(s,"Span","struct"),gen=find(s,"ty::GenericClauses"),clause=find(s,"ty::Clause");
  signature(span.owner,"pub struct Span(u64);");
  same(gen.owner,"Span",span);same(gen.owner,"Clause",clause);
  signature(gen.owner,"pub clauses:&'tcx[(Clause<'tcx>,Span)],");
  signature(clause.owner,"pub fn kind(self)->ty::Binder<'tcx,ClauseKind<'tcx>>");
  for(const t of ["ClauseKind","TraitRef","ProjectionClause"])
    signature(clause.owner,"pub type "+t+"<'tcx>=ir::"+t+"<TyCtxt<'tcx>>;");
  const pred=find(clause.owner,"ir::ClauseKind"),projection=find(clause.owner,"ir::ProjectionClause");
  signature(pred.owner,"Projection(ty::ProjectionClause<I>),");
  signature(projection.owner,"pub struct ProjectionClause<I:Interner>{pub projection_term:ty::AliasTerm<I>,pub term:I::Term,}");
  signature(find(clause.owner,"ir::AliasTerm").owner,"pub type AliasTerm<I>=Alias<I,AliasTermKind<I>>;");
  signature(pred.owner.parent?.()?.child("term_kind"),"pub fn trait_ref(self,interner:I)->ty::TraitRef<I>");
  signature(find(clause.owner,"ir::Binder").owner,"pub fn skip_binder(self)->T");
  const traitRef=find(clause.owner,"ir::TraitRef");
  const item=traitRef.owner.source().items.get(traitRef.name);
  need(item?.attrs.some(row=>row[0]==="derive_where"&&row.includes("PartialEq")),"trait reference equality");
  const visitor=typeVisitor(ctx,visit);
  const other=(ts:string[],removed:string[])=>ts.filter(t=>!removed.includes(t)).map(quote).join("|");
  const spec=ctx.inputs(s,`import type {Pair} from "@rc2ts/compat";
import type {TypeVisitable,TypeSuperVisitable} from ${quote(visitor.spec)};
export type Span=bigint;
export interface Context<L>{
    readonly Ty:Ty<L>;
    readonly Clauses:TypeSuperVisitable<Context<L>>;
    readonly ErrorGuaranteed:unknown;
}
export type TypeFoldable<L>=TypeVisitable<Context<L>>;
export interface TyCtxt<L>{expand_free_alias_tys<T extends TypeFoldable<L>>(value:T):T}
export interface Ty<L> extends TypeSuperVisitable<Context<L>>{
    kind(): {tag:"Alias";kind:{tag:"Projection"|"Inherent"|"Opaque"|"Free"}} | {tag:"Param";param:ty.ParamTy}
        | {tag:${other(tags,["Alias","Param"])}};
}
export namespace ty {
    interface ParamTy {readonly index:number}
    interface ParamConst {readonly index:number}
    interface EarlyParamRegion {readonly index:number}
    interface Region<L> {
        kind(): {tag:${regions.indexOf("ReEarlyParam")};node:EarlyParamRegion}
            | {tag:${regions.indexOf("ReError")};guar:unknown}
            | {tag:${regions.flatMap((t,i)=>t==="ReEarlyParam"||t==="ReError"?[]:[i]).join("|")};node:unknown};
    }
    interface Const<L> extends TypeSuperVisitable<Context<L>> {
        kind(): {tag:"Param";data:ParamConst}|{tag:${other([...entries(ck).keys()],["Param"])}};
    }
    interface TraitRef<L> extends TypeFoldable<L>{eq(rhs:TraitRef<L>):boolean}
    interface ProjectionClause<L>{
        projection_term:TypeFoldable<L>&{trait_ref(tcx:TyCtxt<L>):TraitRef<L>};
        term:TypeFoldable<L>;
    }
    interface Clause<L>{
        kind():{skip_binder():{tag:"Projection";projection:ProjectionClause<L>}|{tag:${other([...entries(pred).keys()],["Projection"])}}};
    }
    interface GenericClauses<L>{clauses:readonly Pair<Clause<L>,Span>[]}
}
`);
  return {spec,visitor:visitor.spec,early:regions.indexOf("ReEarlyParam")};
}
