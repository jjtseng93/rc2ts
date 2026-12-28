// Interfaces for the operations required by a unit TypeVisitor. Discriminants
// come from the cfg-selected declarations. Ty handles must be interned by
// the caller: pointer identity is what the rustc interner uses for equality.
import {definition} from "./expansion-bridge";
import {parts,type Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {typeName} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {requireShape} from "./record-repetitions";
import {need} from "./traversal-model";
import {markedValues,typeVisitor} from "./type-visitation";

export function smallVectorInputs(s:RecordScope,names:Row){
  for(const name of names){
    const b=s.find([name]);
    need(b&&(b.external==="smallvec::"+name||b.name===name&&b.kind===(name==="smallvec"?"macro":"struct")&&
      b.owner.registry?.startsWith("smallvec-")),"small vector import "+name);
  }
}

export function collectorContext(ctx:RecordIndex){
  const s=ctx.scope,derive=s.find(["derive_where"]);
  need(derive&&(derive.external==="derive_where::derive_where"||derive.kind==="macro"&&derive.owner.registry?.startsWith("derive-where-")),"derive_where");
  smallVectorInputs(s,["SmallVec","smallvec"]);
  const set=definition(s,"SsoHashSet","struct","rustc_data_structures::sso::set");
  signature(set,"pub fn insert(&mut self,elem:T)->bool{self.map.insert(elem,()).is_none()}");
  signature(set,"impl<T> Default for SsoHashSet<T>{");
  const visitor=definition(s,"TypeVisitor","trait","rustc_type_ir::visit");
  for(const name of ["TypeVisitable","TypeSuperVisitable"])definition(s,name,"trait",visitor.id);
  signature(visitor,"fn has_escaping_bound_vars(&self)->bool{");
  const interner=definition(s,"Interner","trait","rustc_type_ir::interner");
  signature(interner,"type Ty:Ty<Self>;");
  signature(interner,"fn opt_alias_variances(self,kind:impl Into<ty::AliasTermKind<Self>>,)->Option<Self::VariancesOf>;");
  signature(interner,"fn item_self_bounds(self,def_id:Self::DefId,)->ty::EarlyBinder<Self,impl IntoIterator<Item=Self::Clause>>;");
  const inherent=visitor.parent?.()?.child("inherent");
  signature(inherent,"pub trait Ty<I:Interner<Ty=Self>>:Copy+Debug+Hash+Eq+Into<I::GenericArg>+Into<I::Term>+IntoKind<Kind=ty::TyKind<I>>+TypeSuperVisitable<I>");
  signature(inherent,"fn as_type_outlives_clause(self)->Option<ty::Binder<I,ty::OutlivesClause<I,I::Ty>>>{");
  const region=definition(s,"Region","struct","rustc_type_ir::sty");
  signature(region,"pub fn is_bound(self)->bool{matches!(self.0.get(),RegionKind::ReBound(..))}");
  const alias=definition(s,"AliasTy","type","rustc_type_ir::ty::alias");
  signature(alias,"pub type AliasTy<I>=Alias<I,AliasTyKind<I>>;");
  signature(alias,"pub args:I::GenericArgs,");
  signature(alias,"pub kind:K,");
  signature(definition(s,"OutlivesClause","struct","rustc_type_ir::predicate"),"pub struct OutlivesClause<I:Interner,A>(pub A,pub Region<I>);");
  const marker=definition(s,"Unnormalized","struct","rustc_type_ir::unnormalized");
  // Only a pure single-field read may be folded into a map closure.
  signature(marker,"pub fn skip_norm_wip(self)->T{self.value}");
  const ir=definition(s,"ty::TyKind","enum","rustc_type_ir::ty_kind");
  definition(s,"ty::AliasTyKind","enum",ir.id);
  definition(s,"ty::InferTy","enum",ir.id);
  signature(ir,"pub enum IsRigid{Yes,No,}");
  signature(ir,`pub enum AliasTyKind<I:Interner>{Projection{def_id:I::TraitAssocTyId},Inherent{def_id:I::InherentAssocTyId},
    Opaque{def_id:I::OpaqueTyId},Free{def_id:I::FreeTyAliasId},}`);
  for(const [method,args] of [["as_closure","ClosureArgs"],["as_coroutine","CoroutineArgs"],["as_coroutine_closure","CoroutineClosureArgs"]]){
    signature(inherent,"fn "+method+"(self)->ty::"+args+"<I>{");
  }
  signature(ir.child("closure"),"pub fn tupled_upvars_ty(self)->I::Ty{");
  signature(ir.child("closure"),"pub fn resume_ty(self)->I::Ty{");
  const base=definition(s,"ty::Variance","enum","rustc_type_ir");
  signature(base,"pub use TyKind::*;");
  signature(base,"pub enum Variance{Covariant,Invariant,Contravariant,Bivariant,}");
  const variance=s.variant(["ty","Bivariant"]);
  need(variance?.owner===base&&variance.name==="Variance"&&variance.variant==="Bivariant","variance tag");
  const generic=definition(s,"ty::GenericArgKind","enum","rustc_type_ir::generic_arg");
  signature(generic,"pub enum GenericArgKind<I:Interner>{Lifetime(Region<I>),Type(I::Ty),Const(Const<I>),}");
  const row=ir.source().items.get("TyKind")!.row;
  const kinds=new Map(parts(row.slice(row.indexOf("{")+1,-1),true).map(p=>[typeName(p[0]),p]));
  for(const [name,payload] of [
    ["FnDef","I::FunctionId,ty::Binder<I,I::GenericArgs>"],["Closure","I::ClosureId,I::GenericArgs"],
    ["Coroutine","I::CoroutineId,I::GenericArgs"],["CoroutineClosure","I::CoroutineClosureId,I::GenericArgs"],
    ["Param","I::ParamTy"],["Placeholder","ty::PlaceholderType<I>"],["Alias","IsRigid,AliasTy<I>"],["Infer","InferTy"]
  ])requireShape(kinds.get(name)??[],name+"("+payload+")",{});
  const visit=typeVisitor(ctx,visitor);
  const mark=markedValues(marker,"new");
  return {kinds,visit:visit.spec,marker:ctx.provide(marker,"constructors",mark.ts)};
}

export function collectorInputs(c:ReturnType<typeof collectorContext>,constructors:Row){
  const names=[...c.kinds.keys()];
  const indices=(...tags:Row)=>tags.map(t=>names.indexOf(t)).join("|");
  const rest=indices(...names.filter(t=>!["Closure","CoroutineClosure","Coroutine","FnDef","Param","Placeholder","Alias","Infer"].includes(t)));
  return `
import type { Interner as IR, Region as R } from "${c.visit.replace(/visitor$/,"inputs")}";
import { TypeVisitor, type TypeSuperVisitable } from "${c.visit}";
import { MapFilters } from "@rc2ts/collections";
import type { Unnormalized } from "${c.marker}";
export { TypeVisitor };
export { InternedSet as SsoHashSet, small_rows as smallvec, VectorList as SmallVec } from "@rc2ts/collections";
export interface Vec<T> extends Array<T>{}
export interface Iterator<T> extends Iterable<T>{next():T|null}
export type Region<I extends Interner<I>>=I["Region"];
export interface Interner<I extends Interner<I>> extends IR{
    readonly Region:R<I>&{is_bound():boolean};
    readonly AliasTy:ty.AliasFields<I>;
    readonly ParamTy:object;
    readonly Ty:Ty<I>;
    readonly DefId:object;
    opt_alias_variances(kind:AliasKind<I>):{get(i:number):number|null}|null;
    item_self_bounds(id:I["DefId"]):Bounds<I>;
}
export interface Bounds<I extends Interner<I>>{
        iter_instantiated(cx:I,args:Args<I>):MapFilters<Unnormalized<I,Clause<I>>>;
}
interface Clause<I extends Interner<I>>{
    as_type_outlives_clause():{no_bound_vars():{t:Ty<I>,r:Region<I>}|null}|null;
}
type AliasKind<I extends Interner<I>>={tag:ty.AliasTyKind,def_id:{into():I["DefId"]}};
export type AliasTy<I extends Interner<I>>=ty.AliasTy<I>;
export namespace ty{
    export type AliasTyKind=0|1|2|3;export const AliasTyKind={Projection:0,Inherent:1,Opaque:2,Free:3} as const
    export type IsRigid=0|1;
    export type PlaceholderType<I>=object;
    export type InferTy=object;
    export const Bivariant=3;
    export type GenericArgKind=0|1|2;export const GenericArgKind={Lifetime:0,Type:1,Const:2} as const
    export const ${names.map((id,i)=>id+"="+i).join(", ")};
    export type AliasTy<I extends Interner<I>>=I["AliasTy"];
    export interface AliasFields<I extends Interner<I>>{
        has_escaping_bound_vars():boolean;
        readonly kind:AliasKind<I>;
        readonly args:Args<I>;
    }
}
export interface Args<I extends Interner<I>>{
    iter():readonly Arg<I>[];
    as_closure():{tupled_upvars_ty():Ty<I>};
    as_coroutine_closure():{tupled_upvars_ty():Ty<I>};
    as_coroutine():{tupled_upvars_ty():Ty<I>;resume_ty():Ty<I>};
}
export interface Arg<I extends Interner<I>>{
    kind():{tag:ty.GenericArgKind};
    visit_with(v:TypeVisitor<I>):void;
}
export interface Ty<I extends Interner<I>> extends TypeSuperVisitable<I>{
    kind():Kind<I>;
}
export type Kind<I extends Interner<I>>=
 | {tag:${indices("FnDef")},args:{no_bound_vars():{unwrap():Args<I>}}}
 | {tag:${indices("Closure","CoroutineClosure","Coroutine")},args:Args<I>}
 | {tag:${indices("Param")},p:I["ParamTy"]}
 | {tag:${indices("Placeholder")},p:ty.PlaceholderType<I>}
 | {tag:${indices("Alias")},is_rigid:ty.IsRigid,alias_ty:ty.AliasTy<I>}
 | {tag:${indices("Infer")},infer_ty:ty.InferTy}
 | {tag:${rest}};
export type Variant<X>={[K in keyof X]:{tag:K}&{[P in Uncapitalize<K&string>]:X[K]}}[keyof X];
export const Component={
${constructors.join("\n")}
};
`;
}
