import {definition} from "./expansion-bridge";
import {flagConstants} from "./folder-erasure";
import {signature} from "./lint-handler";
import {parts} from "./item-syntax";
import {attributes} from "./record-index";
import {identifierToken} from "./rust";
import type {RecordIndex,RecordScope} from "./record-index";
import {checkSimilarity} from "./similarity";
import {project} from "./temp-projections";
import {markedValues} from "./type-visitation";
import {need} from "./traversal-model";

// Observe only the discriminant of untouched values. Preserve all of
// their data on the original object passed into super_fold_with.
function tags(owner:RecordScope,name:string,split:string){
  const entry=owner.source().items.get(name)!;
  const body=entry.row.slice(entry.row.indexOf("{",entry.start)+1,-1);
  const names=parts(body).map(xs=>xs[attributes(xs).end]);
  need(names.includes(split)&&names.every(identifierToken)&&new Set(names).size===names.length,"alias discriminants");
  return names.filter(k=>k!==split).map(k=>JSON.stringify(k)).join("|");
}

// Resolve the constructor and every statically dispatched free function.
// The caller supplies an interner and borrowed TypeFoldable values, including
// the super_fold_with traversal of any non-alias nodes.
export function aliasRigidity(ctx:RecordIndex,sty:RecordScope){
  const binder=definition(sty,"ir::EarlyBinder","struct","rustc_type_ir::binder");
  const fold=definition(binder,"TypeFoldable","trait","rustc_type_ir::fold");
  const ir=fold.parent?.();
  need(ir&&binder.find(["PhantomData"])?.external==="core::marker::PhantomData","binder imports");
  const ids=definition(binder,"Interner","trait","rustc_type_ir::interner");
  const marker=definition(fold,"ty::Unnormalized","struct","rustc_type_ir::unnormalized");
  const consts=definition(fold,"Const","struct","rustc_type_ir::sty::consts");
  const types=definition(fold,"ty::TyKind","enum","rustc_type_ir::ty_kind");
  const visit=definition(fold,"TypeVisitable","trait","rustc_type_ir::visit");
  signature(types,"pub enum IsRigid{Yes,No,}");
  signature(types,"Alias(IsRigid,AliasTy<I>),");
  const ct=definition(consts,"ConstKind","enum","rustc_type_ir::const_kind");
  signature(ct,"Alias(ty::IsRigid,ty::AliasConst<I>),");
  signature(ids,"fn mk_ct_from_kind(self,kind:ConstKind<Self>)->Const<Self>;");
  signature(ir.child("inherent"),"fn new_alias(interner:I,is_rigid:ty::IsRigid,alias_ty:ty::AliasTy<I>)->Self;");
  signature(consts,"pub fn kind(self)->ConstKind<I>{*self.0.get()}");
  signature(fold,"pub trait TypeFolder<I:Interner>:Sized{");
  signature(fold,"use crate::visit::{TypeVisitable,TypeVisitableExt as _};");
  signature(visit,"fn has_type_flags(&self,flags:TypeFlags)->bool;");
  for(const n of ["has_rigid_aliases","has_non_rigid_aliases","has_opaque_types"])signature(visit,"fn "+n+"(&self)->bool{");
  need(fold.find(["Interner"])?.owner===ids&&fold.find(["ty","Const"])?.owner===consts,"shared fold context");
  const flags=flagConstants({...ctx,scope:ir},"TypeFlags",["HAS_ALIAS","HAS_CONST_ALIAS"]);
  const marked=markedValues(marker,"new");
  ctx.provide(marker,"constructors",marked.ts);

  ctx.provide(consts,"aliasTypes",`import type * as f from "../fold.rigidInputs";
export type Interner<I>=I extends f.Interner?I:never;
export type ConstKind<I>=f.ConstKind<Interner<I>>;
export type AliasConst<I>=f.AliasConst<Interner<I>>;
export type IsRigid=0|1;
export const ConstKind={Alias<I>(is_rigid:IsRigid,alias_const:AliasConst<I>):ConstKind<I>{
 return {tag:"Alias",is_rigid,alias_const};
}}
`);
  project(ctx,consts,"alias",[["impl<I:Interner>Const<I>",
    "pub fn new(interner:I,kind:ConstKind<I>)->Self{interner.mk_ct_from_kind(kind)}",
    "pub fn new_alias(interner:I,is_rigid:IsRigid,alias_const:AliasConst<I>)->Self{Self::new(interner,ConstKind::Alias(is_rigid,alias_const))}",
  ]],`import {Interner,ConstKind,IsRigid,AliasConst} from "./consts.aliasTypes";
export class Const {
 static new<I>(interner:Interner<I>,kind:ConstKind<I>){
    return interner.mk_ct_from_kind(kind)
 }
 static new_alias<I>(interner:Interner<I>,is_rigid:IsRigid,alias_const:AliasConst<I>){
   return Const.new(interner,ConstKind.Alias(is_rigid,alias_const))
 }
}
`);
  ctx.provide(fold,"kinds",`import type {RigidnessFolder} from "./fold.rigid";
import type {Interner,TypeVisitable} from "./fold.rigidInputs";
export {Unnormalized} from "./unnormalized.constructors";
export {TypeFlags} from "${flags.spec}";
export const Alias="Alias",ConstKind={Alias} as const;
export const AliasTyKind={Opaque:"Opaque"} as const;
export const IsRigid={Yes:0,No:1} as const;
export interface Binder<I extends Interner,T> extends TypeVisitable<I>{
 super_fold_with(f:RigidnessFolder<I>):Binder<I,T>;
}
`);
  ctx.provide(fold,"rigidInputs",`import type {RigidnessFolder} from "./fold.rigid";
export * as ty from "./fold.kinds";
import {Const as Constructor} from "./sty/consts.alias";
export const Const=Constructor;
export interface TypeVisitable<I>{
 has_non_rigid_aliases():boolean;
 has_rigid_aliases():boolean;
 has_type_flags(flags:number):boolean;
 has_opaque_types():boolean;
}
export interface TypeFoldable<I extends Interner,T> extends TypeVisitable<I>{
 fold_with(folder:RigidnessFolder<I>):T;
}
export interface PredicateProxy<I extends Interner> extends TypeVisitable<I>{
 super_fold_with(folder:RigidnessFolder<I>):this;
}
export interface AliasTy<I extends Interner>{
 kind:{tag:"Opaque"|${tags(types,"AliasTyKind","Opaque")}};
 fold_with(f:RigidnessFolder<I>):AliasTy<I>;
}
export interface AliasConst<I extends Interner>{fold_with(f:RigidnessFolder<I>):AliasConst<I>}
export type ConstKind<I extends Interner>={tag:"Alias",is_rigid:0|1,alias_const:AliasConst<I>};
export interface Ty<I extends Interner> extends TypeFoldable<I,I["Ty"]>{
 kind():{tag:"Alias",is_rigid:0|1,alias_ty:AliasTy<I>}|{tag:${tags(types,"TyKind","Alias")}};
 super_fold_with(folder:RigidnessFolder<I>):I["Ty"];
}
export type Const<I extends Interner>=I["Const"];
interface Ct<I extends Interner> extends TypeFoldable<I,I["Const"]>{
 kind():ConstKind<I>|{tag:${tags(ct,"ConstKind","Alias")}};
 super_fold_with(folder:RigidnessFolder<I>):I["Const"];
}
interface Methods<I extends Interner>{
 Ty:{new_alias(cx:I,is_rigid:0|1,alias_ty:AliasTy<I>):I["Ty"]};
}
export interface Interner{
 readonly Ty:Ty<Interner>;
 readonly Const:Ct<Interner>;
 readonly Clauses:PredicateProxy<Interner>;
 readonly types:Methods<Interner>;
 mk_ct_from_kind(kind:ConstKind<Interner>):this["Const"];
}
`);
  const foldImports="use crate::visit::{TypeVisitable,TypeVisitableExt as _};use crate::{self as ty, Const, Interner};";
  const caller=`pub fn set_aliases_to_non_rigid<I: Interner, T>(cx: I, value: T) -> ty::Unnormalized<I, T>
where
    T: TypeFoldable<I>,
{
    let folded = set_aliases_rigidness_with_mode(cx, value, RigidnessFoldMode::AllToNonRigid);
    ty::Unnormalized::new(folded)
}`;
  const implementation=`fn set_aliases_rigidness_with_mode<I: Interner, T>(cx: I, value: T, mode: RigidnessFoldMode) -> T
where
    T: TypeFoldable<I>,
{
    if !mode.needs_change(&value) {
        return value;
    }

    let mut folder = RigidnessFolder { cx, mode };
    value.fold_with(&mut folder)
}

enum RigidnessFoldMode {
    AllToRigid,
    AllToNonRigid,
    TypeToRigid,
    OpaqueToNonRigid,
}

impl RigidnessFoldMode {
    fn needs_change<I: Interner, T: TypeVisitable<I>>(&self, v: &T) -> bool {
        match self {
            RigidnessFoldMode::AllToRigid => v.has_non_rigid_aliases(),
            RigidnessFoldMode::AllToNonRigid => v.has_rigid_aliases(),
            RigidnessFoldMode::TypeToRigid => {
                v.has_non_rigid_aliases()
                    && v.has_type_flags(ty::TypeFlags::HAS_ALIAS - ty::TypeFlags::HAS_CONST_ALIAS)
            }
            RigidnessFoldMode::OpaqueToNonRigid => v.has_rigid_aliases() && v.has_opaque_types(),
        }
    }
}

// Set aliases to be rigid or non-rigid according to the mode.
struct RigidnessFolder<I: Interner> {
    cx: I,
    mode: RigidnessFoldMode,
}

impl<I: Interner> TypeFolder<I> for RigidnessFolder<I> {
    #[inline]
    fn cx(&self) -> I {
        self.cx
    }

    fn fold_binder<T: TypeFoldable<I>>(&mut self, t: ty::Binder<I, T>) -> ty::Binder<I, T> {
        if self.mode.needs_change(&t) { t.super_fold_with(self) } else { t }
    }

    fn fold_ty(&mut self, t: I::Ty) -> I::Ty {
        if !self.mode.needs_change(&t) {
            return t;
        }

        match t.kind() {
            ty::Alias(is_rigid, alias_ty) => {
                let alias_ty = alias_ty.fold_with(self);
                match self.mode {
                    RigidnessFoldMode::AllToRigid | RigidnessFoldMode::TypeToRigid => {
                        I::Ty::new_alias(self.cx(), ty::IsRigid::Yes, alias_ty)
                    }
                    RigidnessFoldMode::AllToNonRigid => {
                        I::Ty::new_alias(self.cx(), ty::IsRigid::No, alias_ty)
                    }
                    RigidnessFoldMode::OpaqueToNonRigid => {
                        if let ty::AliasTyKind::Opaque { .. } = alias_ty.kind {
                            I::Ty::new_alias(self.cx(), ty::IsRigid::No, alias_ty)
                        } else {
                            I::Ty::new_alias(self.cx(), is_rigid, alias_ty)
                        }
                    }
                }
            }
            _ => t.super_fold_with(self),
        }
    }

    fn fold_const(&mut self, c: Const<I>) -> Const<I> {
        if !self.mode.needs_change(&c) {
            return c;
        }

        match c.kind() {
            ty::ConstKind::Alias(is_rigid, alias_const) => {
                let alias_const = alias_const.fold_with(self);
                match self.mode {
                    RigidnessFoldMode::AllToRigid => {
                        Const::new_alias(self.cx, ty::IsRigid::Yes, alias_const)
                    }
                    RigidnessFoldMode::AllToNonRigid => {
                        Const::new_alias(self.cx(), ty::IsRigid::No, alias_const)
                    }
                    RigidnessFoldMode::OpaqueToNonRigid | RigidnessFoldMode::TypeToRigid => {
                        Const::new_alias(self.cx(), is_rigid, alias_const)
                    }
                }
            }
            _ => c.super_fold_with(self),
        }
    }

    fn fold_predicate<P: PredicateProxy<I>>(&mut self, p: P) -> P {
        if self.mode.needs_change(&p) { p.super_fold_with(self) } else { p }
    }

    fn fold_clauses(&mut self, c: I::Clauses) -> I::Clauses {
        if self.mode.needs_change(&c) { c.super_fold_with(self) } else { c }
    }
}`;
  signature(fold,caller);
  signature(fold,implementation);
  const body=`import {Interner, TypeVisitable, TypeFoldable, Const, ty, PredicateProxy} from "./fold.rigidInputs";
export function set_aliases_to_non_rigid<I extends Interner,T extends TypeFoldable<I,T>>(cx:I,value:T):ty.Unnormalized<I,T>{
  let folded=set_aliases_rigidness_with_mode(cx,value,RigidnessFoldMode.AllToNonRigid);
  return ty.Unnormalized.new(folded)
}
function set_aliases_rigidness_with_mode<I extends Interner,T extends TypeFoldable<I,T>>(cx:I,value:T,mode:RigidnessFoldMode):T{
  if(!RigidnessFoldMode.needs_change(mode,value)){
    return value;
  }
  let folder=new RigidnessFolder(cx,mode);
  return value.fold_with(folder)
}

type RigidnessFoldMode=0|1|2|3;
const RigidnessFoldMode={
  AllToRigid:0,
  AllToNonRigid:1,
  TypeToRigid:2,
  OpaqueToNonRigid:3,
  needs_change<I extends Interner,T extends TypeVisitable<I>>(self:RigidnessFoldMode,v:T):boolean{
    switch(self){
      case RigidnessFoldMode.AllToRigid:return v.has_non_rigid_aliases();
      case RigidnessFoldMode.AllToNonRigid:return v.has_rigid_aliases();
      case RigidnessFoldMode.TypeToRigid:return v.has_non_rigid_aliases()
          &&v.has_type_flags(ty.TypeFlags.HAS_ALIAS-ty.TypeFlags.HAS_CONST_ALIAS);
      case RigidnessFoldMode.OpaqueToNonRigid:return v.has_rigid_aliases()&&v.has_opaque_types();

    }
  }
} as const;

export class RigidnessFolder<I extends Interner>{
 constructor(private cx_:I,private mode:RigidnessFoldMode){}
 cx():I{return this.cx_}
 fold_binder<T extends TypeFoldable<I,T>>(t:ty.Binder<I,T>):ty.Binder<I,T>{
   return RigidnessFoldMode.needs_change(this.mode,t)?t.super_fold_with(this):t
 }
 fold_ty(t:I["Ty"]):I["Ty"]{
   if(!RigidnessFoldMode.needs_change(this.mode,t)){
      return t;
   }
   let I=this.cx_.types;
   let kind=t.kind();
   if(kind.tag===ty.Alias){
     let {is_rigid}=kind;
     let alias_ty=kind.alias_ty.fold_with(this);
     switch(this.mode){
       case RigidnessFoldMode.AllToRigid:case RigidnessFoldMode.TypeToRigid:
         return I.Ty.new_alias(this.cx(),ty.IsRigid.Yes,alias_ty)
       case RigidnessFoldMode.AllToNonRigid:
         return I.Ty.new_alias(this.cx(),ty.IsRigid.No,alias_ty)
       case RigidnessFoldMode.OpaqueToNonRigid:
         if(alias_ty.kind.tag===ty.AliasTyKind.Opaque){
            return I.Ty.new_alias(this.cx(),ty.IsRigid.No,alias_ty)
         }else{
            return I.Ty.new_alias(this.cx(),is_rigid,alias_ty)
         }
     }
   }
   return t.super_fold_with(this)
 }
 fold_const(c:Const<I>):Const<I>{
   if(!RigidnessFoldMode.needs_change(this.mode,c)){
      return c;
   }
   let kind=c.kind();
   if(kind.tag===ty.ConstKind.Alias){
     let {is_rigid}=kind;
     let alias_const=kind.alias_const.fold_with(this);
     switch(this.mode){
       case RigidnessFoldMode.AllToRigid:
         return Const.new_alias(this.cx_,ty.IsRigid.Yes,alias_const)
       case RigidnessFoldMode.AllToNonRigid:
         return Const.new_alias(this.cx(),ty.IsRigid.No,alias_const)
       case RigidnessFoldMode.OpaqueToNonRigid:case RigidnessFoldMode.TypeToRigid:
         return Const.new_alias(this.cx(),is_rigid,alias_const)
     }
   }
   return c.super_fold_with(this)
 }
 fold_predicate<P extends PredicateProxy<I>>(p:P):P{
   return RigidnessFoldMode.needs_change(this.mode,p)?p.super_fold_with(this):p
 }
 fold_clauses(c:I["Clauses"]):I["Clauses"]{
   return RigidnessFoldMode.needs_change(this.mode,c)?c.super_fold_with(this):c
 }
}
`;
  checkSimilarity(fold.id+"::RigidnessFolder",foldImports+caller+"\n"+implementation,body);
  ctx.provide(fold,"rigid",body);
  ctx.provide(binder,"fixed",`export {PhantomData} from "@rc2ts/host";
export type {TypeFoldable,Interner} from "./fold.rigidInputs";
export * as ty from "./fold.rigid";
`);
  const imports="use std::marker::PhantomData;use crate::fold::TypeFoldable;use crate::{self as ty,Interner};";
  const record=`pub struct EarlyBinder<I: Interner, T> {
    value: T,
    #[derive_where(skip(Debug))]
    _tcx: PhantomData<fn() -> I>,
}`;
  const binding=`impl<I: Interner, T: TypeFoldable<I>> EarlyBinder<I, T> {
    pub fn bind(cx: I, value: T) -> EarlyBinder<I, T> {
        let value = ty::set_aliases_to_non_rigid(cx, value).skip_normalization();
        EarlyBinder { value, _tcx: PhantomData }
    }
}`;
  signature(binder,record);
  signature(binder,binding);
  const ts=`import {PhantomData,TypeFoldable,ty,Interner} from "./binder.fixed";
export interface EarlyBinder<I extends Interner,T>{
  value:T,
  _tcx:PhantomData<()=>I>,
}
export class impl<I extends Interner,T extends TypeFoldable<I,T>>{
  bind(cx:I,value:T):EarlyBinder<I,T>{
   value=ty.set_aliases_to_non_rigid(cx,value).skip_normalization();
   return {value,_tcx:PhantomData}
  }
}
`;
  checkSimilarity(binder.id+"::bind",imports+record+binding,ts);
  return ctx.provide(binder,"fixedBind",ts);
}
