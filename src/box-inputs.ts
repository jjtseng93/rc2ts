// Only root locals enter the field helpers. Debug projections come from
// upstream PlaceRefs and retain their full type query at each prefix.
import {signature} from "./lint-handler";
import {find,same,inputMethod} from "./query-contract";
import {enumChoices} from "./walk-types";
import {placeExtensions} from "./owned-projections";
import {queueVisitor} from "./patch-assignments";
import type {RecordIndex,RecordScope} from "./record-index";
import type {Directives} from "./use";
import {need} from "./traversal-model";
import {fromLocal,emptyLocalTypes} from "./pointer-inputs";
import {project} from "./temp-projections";

function fieldPlace(op:RecordScope,syntax:RecordScope){
  return fromLocal(op,syntax,{
    source:[`pub fn project_to_field(
        self,
        idx: FieldIdx,
        local_decls: &(impl HasLocalDecls<'tcx> + ?Sized),
        tcx: TyCtxt<'tcx>,
    ) -> Self {
        assert!(!self.ty(local_decls, tcx).ty.is_enum());
        self.project_to_variant_field(FIRST_VARIANT, idx, local_decls, tcx)
    }`,
    `pub fn project_to_variant_field(
        self,
        variant_idx: VariantIdx,
        field_idx: FieldIdx,
        local_decls: &(impl HasLocalDecls<'tcx> + ?Sized),
        tcx: TyCtxt<'tcx>,
    ) -> Self {
        let ty = self.ty(local_decls, tcx).ty;
        let ty::Adt(adt, args) = ty.kind() else { panic!("projecting to field of non-ADT {ty}") };
        let variant = adt.variant(variant_idx);
        let field = &variant.fields[field_idx];
        let field_ty = field.ty(tcx, args).skip_norm_wip();
        let mut more_projections = SmallVec::<[PlaceElem<'tcx>; 2]>::new();
        if adt.is_enum() {
            more_projections.push(ProjectionElem::Downcast(Some(variant.name), variant_idx));
        };
        more_projections.push(ProjectionElem::Field(field_idx, field_ty));
        self.project_deeper(&more_projections, tcx)
    }`],
    code:`    public project_to_field(idx:FieldIdx,local_decls:HasLocalDecls<tcx>,tcx:TyCtxt<tcx>){
        const self=this;
        assert(!self.ty(local_decls,tcx).ty.is_enum());
        return self.project_to_variant_field(FIRST_VARIANT,idx,local_decls,tcx)
    }
    public project_to_variant_field(variant_idx:VariantIdx,field_idx:FieldIdx,local_decls:HasLocalDecls<tcx>,tcx:TyCtxt<tcx>){
        const self=this;
        let ty=self.ty(local_decls,tcx).ty;
        let kind=ty.kind();
        if(kind.tag!=="Adt")throw Error("projecting to field of non-ADT "+String(ty));
        let {adt,args}=kind.Adt;
        let variant=adt.variant(variant_idx);
        let field=variant.fields[field_idx>>>0];
        let field_ty=field.ty(tcx,args).skip_norm_wip();
        let more_projections:Elem<tcx>[]=[];
        if(adt.is_enum()){
            more_projections.push(ProjectionElem.Downcast(Some(variant.name),variant_idx));
        }
        more_projections.push(ProjectionElem.Field(field_idx,field_ty));
        return Owned.from<tcx>(self.local).project_deeper(more_projections,tcx)
    }
`});
}

function constructors(ctx:RecordIndex,sty:RecordScope,imports:string){
  return project(ctx,sty,"ptr",[
    ["impl<'tcx> Ty<'tcx>",
     `pub fn new_pat(tcx:TyCtxt<'tcx>,base:Ty<'tcx>,pat:ty::Pattern<'tcx>)->Ty<'tcx>{tcx.interners.intern_pat(base,pat)}`,
     `pub fn new_ptr(tcx:TyCtxt<'tcx>,ty:Ty<'tcx>,mutbl:ty::Mutability)->Ty<'tcx>{tcx.interners.intern_raw_ptr(ty,mutbl)}`,
     `pub fn new_imm_ptr(tcx:TyCtxt<'tcx>,ty:Ty<'tcx>)->Ty<'tcx>{Ty::new_ptr(tcx,ty,hir::Mutability::Not)}`,
     `pub fn new_adt(tcx:TyCtxt<'tcx>,def:AdtDef<'tcx>,args:GenericArgs<'tcx>)->Ty<'tcx>{
         tcx.debug_assert_args_compatible(def.did(),args);
         tcx.debug_assert_adt_def_kind_compatible(def);
         tcx.interners.intern_adt(def,args)
     }`],
  ],`import {TyCtxt,Mutability,Pattern,AdtDef,GenericArgs,Type} from "${imports}";
export type Ty<tcx>=Type<tcx>;
export const Ty={
    new_pat<tcx>(tcx:TyCtxt<tcx>,base:Ty<tcx>,pat:Pattern<tcx>):Ty<tcx>{
        return tcx.interners.intern_pat(base,pat)
    },
    new_ptr<tcx>(tcx:TyCtxt<tcx>,ty:Ty<tcx>,mutbl:Mutability):Ty<tcx>{
        return tcx.interners.intern_raw_ptr(ty,mutbl)
    },
    new_imm_ptr<tcx>(tcx:TyCtxt<tcx>,ty:Ty<tcx>):Ty<tcx>{
        return Ty.new_ptr(tcx,ty,Mutability.Not)
    },
    new_adt<tcx>(tcx:TyCtxt<tcx>,def:AdtDef<tcx>,args:GenericArgs<tcx>):Ty<tcx>{
        tcx.debug_assert_args_compatible(def.did(),args);
        tcx.debug_assert_adt_def_kind_compatible(def);
        return tcx.interners.intern_adt(def,args)
    }
}
`);
}

export function boxInputs(ctx:RecordIndex,d:Directives){
  const {s,mir,op,patch,data,ty}=queueVisitor(ctx,d,[
    "rustc_abi::FieldIdx","rustc_middle::ty","rustc_middle::ty::PatternKind","rustc_middle::ty::Ty","rustc_span::span_bug"
  ]);
  const syntax=find(s,"Operand").owner;
  const tcx=find(s,"TyCtxt").owner,sty=find(s,"Ty").owner.child("sty");
  need(sty,"missing type constructors");
  const field=find(s,"FieldIdx"),variant=find(op,"VariantIdx");
  need(field.indexMax&&variant.indexMax,"checked field indices");
  signature(variant.owner,"const FIRST_VARIANT = 0;");
  same(op,"FieldIdx",field);
  for(const key of ["PlaceRef","ProjectionElem","VarDebugInfoContents","PlaceElem"])same(s,key,find(mir,key));
  for(const [b,k] of [["CastKind","BoxDerefTransmute"],["ProjectionElem","Deref"]]){
    const v=enumChoices(find(s,b)).get(k);
    need(v&&!v.fields&&!v.tuple,"unit variant "+k);
  }
  for(const v of ["Copy(Place<'tcx>),","Cast(CastKind,Operand<'tcx>,Ty<'tcx>),","Field(FieldIdx,T),","Downcast(Option<Symbol>,VariantIdx),"])signature(syntax,v);
  for(const sig of ["pub fn boxed_ty(self)->Option<Ty<'tcx>>","pub fn ty_adt_def(self)->Option<AdtDef<'tcx>>","pub fn is_enum(self)->bool","pub fn kind(self)->TyKind<'tcx>"])signature(sty,sig);
  for(const sig of ["place_elems:pub mk_place_elems(PlaceElem<'tcx>),","pat:pub mk_pat(PatternKind<'tcx>):Pattern->Pattern<'tcx>,",
    "pub fn mk_args(self,args:&[GenericArg<'tcx>])->ty::GenericArgs<'tcx>",
    "pub fn lang_items(self)->&'tcx rustc_attr_ir::lang_items::LanguageItems",
    "pub(super) fn intern_pat(&self,base:Ty<'tcx>,pat:Pattern<'tcx>)->Ty<'tcx>",
    "pub(super) fn intern_adt(&self,def:AdtDef<'tcx>,args:ty::GenericArgs<'tcx>)->Ty<'tcx>",
    "pub(super) fn intern_raw_ptr(&self,pointee:Ty<'tcx>,mutability:hir::Mutability,)->Ty<'tcx>",
    "fn debug_assert_args_compatible(self,def_id:DefId,args:ty::GenericArgs<'tcx>)",
    "fn debug_assert_adt_def_kind_compatible(self,def:AdtDef<'tcx>)"])signature(tcx,sig);
  for(const sig of ["query type_of(key:DefId)->ty::EarlyBinder<'tcx,Ty<'tcx>>","query adt_def(key:DefId)->ty::AdtDef<'tcx>","query def_span(def_id:DefId)->Span"])signature(mir.parent?.()?.child("queries"),sig);
  const adt=find(s,"ty::AdtDef").owner;
  for(const sig of ["pub fn did(self)->DefId","pub fn variant(self,idx:VariantIdx)->&'tcx VariantDef","pub fn non_enum_variant(self)->&'tcx VariantDef","pub fn is_enum(self)->bool"])signature(adt,sig);
  signature(sty.parent?.(),"pub fn ty(&self,tcx:TyCtxt<'tcx>,args:GenericArgs<'tcx>)->Unnormalized<'tcx,Ty<'tcx>>");
  inputMethod(ctx,op,"impl<'tcx> Place<'tcx>","fn iter_projections(self,)->impl Iterator<Item=(PlaceRef<'tcx>,PlaceElem<'tcx>)>+DoubleEndedIterator");
  inputMethod(ctx,op,"impl<'tcx> PlaceRef<'tcx>","fn ty<D>(&self,local_decls:&D,tcx:TyCtxt<'tcx>)->PlaceTy<'tcx> where D:?Sized+HasLocalDecls<'tcx>,");
  placeExtensions(mir);
  const body=fieldPlace(op,syntax);
  const ptr=constructors(ctx,sty,"./sty.intern");
  const checked=find(s,"rustc_attr_ir::lang_items::LanguageItems").owner;
  signature(checked,"OwnedBox,sym::owned_box,owned_box,Target::Struct,GenericRequirement::Minimum(1);");
  signature(find(s,"ty::PatternKind").owner,"pub type PatternKind<'tcx>=ir::PatternKind<TyCtxt<'tcx>>;");
  signature(find(sty,"rustc_type_ir::PatternKind").owner,"NotNull,");
  signature(find(sty,"rustc_type_ir::EarlyBinder").owner,"pub fn instantiate_identity(self)->Unnormalized<I,T>");
  signature(find(sty,"rustc_type_ir::Unnormalized").owner,"pub fn skip_norm_wip(self)->T");
  signature(find(mir,"Mutability").owner,"pub enum Mutability{Not,Mut,}");
  signature(mir,"impl<'tcx> HasLocalDecls<'tcx> for LocalDecls<'tcx>{#[inline] fn local_decls(&self)->&LocalDecls<'tcx>{self}}");
  const index=ctx.typeImport(s,["rustc_abi","FieldIdx"],true);
  const ident=ctx.typeImport(s,["rustc_span","def_id","DefId"],true);
  const span=ctx.typeImport(s,["rustc_span","Symbol"],true);
  const api=ctx.provide(sty,"intern",`import type * as m from "${data}";
import type {VariantIdx} from "${index}";
import type {Symbol} from "${span}";
import type {DefId} from "${ident}";
export type {DefId};
export enum Mutability {Not,Mut}
export const PatternKind={NotNull:{tag:"NotNull"}} as const;
export interface Pattern<T>{readonly pattern:typeof PatternKind.NotNull;}
export interface GenericArg<T>{readonly ty:Type<T>;}
export type GenericArgs<T>=readonly GenericArg<T>[];
type Unnormalized<T>={skip_norm_wip():Type<T>};
interface Field<T>{did:DefId;ty(tcx:TyCtxt<T>,args:GenericArgs<T>):Unnormalized<T>;}
interface Variant<T>{name:Symbol;fields:readonly Field<T>[];}
export interface AdtDef<T>{
    did():DefId;
    variant(idx:VariantIdx):Variant<T>;
    is_enum():boolean;
    non_enum_variant():Variant<T>;
}
export type Type<T>=m.Ty<T>&{
    kind():{tag:"Adt";Adt:{adt:AdtDef<T>;args:GenericArgs<T>}}|{tag:"Other"};
    ty_adt_def():AdtDef<T>|null;
    boxed_ty():Type<T>|null;
    is_enum():boolean;
    into():GenericArg<T>;
};
export interface TyCtxt<T> extends m.PlaceInterner<T>{
    lang_items():{owned_box():DefId|null};
    adt_def(id:DefId):AdtDef<T>;
    type_of(id:DefId):{instantiate_identity():Unnormalized<T>};
    def_span(id:DefId):m.Span;
    mk_args(args:GenericArgs<T>):GenericArgs<T>;
    mk_pat(kind:typeof PatternKind.NotNull):Pattern<T>;
    debug_assert_args_compatible(id:DefId,args:GenericArgs<T>):void;
    debug_assert_adt_def_kind_compatible(def:AdtDef<T>):void;
    interners:{
        intern_pat(base:Type<T>,pat:Pattern<T>):Type<T>;
        intern_adt(def:AdtDef<T>,args:GenericArgs<T>):Type<T>;
        intern_raw_ptr(ty:Type<T>,mutbl:Mutability):Type<T>;
    };
}
`);
  const inputs=ctx.relative(patch,"inputs");
  ctx.provide(s,"api",`import type * as m from "${data}";
import type * as p from "${inputs}";
import type {TyCtxt as Ctx} from "${ty}";
import type {TyCtxt as Queries} from "${api}";
import type {FieldIdx as Index,VariantIdx} from "${index}";
import type {Symbol} from "${span}";
import {newtype_index} from "@rc2ts/collections";
import {Some,None,type Option,type bool} from "@rc2ts/compat";
import {Place as Owned,type Local,type PlaceElem as Elem} from "${data}";
import {Ty} from "${ptr}";
export {Ty};
export {PatternKind,type AdtDef} from "${api}";
export {BasicBlock} from "${inputs}";
export {MutVisitor} from "rustc_middle/mir/visit";
export {Operand,type Location} from "${data}";
export namespace visit {
    export type Place<T>=m.Place<T>;
    export type PlaceContext=import("@/rustc_middle/mir/visit/walk").PlaceContext;
}
export function span_bug(span:m.Span,message:string):never{
    throw TypeError(message+" at span "+String(span),{cause:span})
}
export type TyCtxt<T>=Ctx<T>&Queries<T>;
type FieldIdx=Index;
export const FieldIdx=newtype_index<FieldIdx>(${field.indexMax});
const FIRST_VARIANT=newtype_index<VariantIdx>(${variant.indexMax}).ZERO;
function assert(value:boolean){if(!value)throw Error("expected a struct or union")}
const ProjectionElem={
    Field<T>(idx:FieldIdx,ty:Ty<T>):Elem<T>{const pair:[FieldIdx,Ty<T>]=[idx,ty];const x={kind:"Field" as const,Field:pair,Downcast:undefined};return x;},
    Downcast<T>(name:Option<Symbol>,idx:VariantIdx):Elem<T>{const pair:[Option<Symbol>,VariantIdx]=[name,idx];const x={kind:"Downcast" as const,Field:undefined,Downcast:pair};return x;},
    Deref:{kind:"Deref" as const,Field:undefined,Downcast:undefined}
};
export const PlaceElem=ProjectionElem;
export type {Elem};
export const CastKind={BoxDerefTransmute:{tag:"BoxDerefTransmute"}} as const;
export const Rvalue={
    Cast<T>(kind:typeof CastKind.BoxDerefTransmute,op:m.Operand<T>,ty:m.Ty<T>):m.Rvalue<T>{
        return {kind:"Cast",Cast:[kind,op,ty]};
    }
};
type HasLocalDecls<T>=readonly {ty:Ty<T>}[];
export interface LocalDecls<T> extends Array<m.LocalDecl<T>&{ty:Ty<T>}>{}
type Base<T>=m.PlaceRef<T>&{ty(decls:LocalDecls<T>,tcx:TyCtxt<T>):{ty:Ty<T>}};
type DebugPlace<T>=m.Place<T>&{iter_projections():Iterable<{base:Base<T>;elem:Elem<T>}>};
type Debug<T>={value:{kind:"Place";Place:DebugPlace<T>}|Exclude<m.VarDebugInfoContents<T>,{kind:"Place"}>};
export interface Body<T> extends p.Body<T>{
    local_decls:LocalDecls<T>;
    var_debug_info:Debug<T>[];
    basic_blocks:Omit<p.Body<T>["basic_blocks"],"as_mut_preserves_cfg">&{
        as_mut_preserves_cfg():(p.BasicBlockData<T>&m.BasicBlockData<T>)[];
    };
}
${emptyLocalTypes()}${body}`);
  return {api:ctx.relative(s,"api"),patch:ctx.relative(patch)};
}
