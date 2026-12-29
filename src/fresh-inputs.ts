import {definition} from "./expansion-bridge";
import {folderMethods} from "./folder-methods";
import {freshConsts,freshTypes} from "./fresh-constructors";
import {signature,variantTags} from "./lint-handler";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import type {Directives} from "./use";

export function freshInputs(ctx:RecordIndex,d:Directives){
  const paths=new Set(["std::collections::hash_map::Entry","rustc_data_structures::fx::FxHashMap","rustc_middle::ty",
    ...["Ty","TyCtxt","TypeFoldable","TypeFolder","TypeSuperFoldable","TypeVisitableExt"].map(n=>"rustc_middle::ty::"+n),
    "rustc_span::bug","super::InferCtxt"]);
  const s=ctx.scope;
  for(const u of d.uses)need(!u.vis&&!u.glob&&!u.extern&&u.path.at(-1)===u.local&&paths.delete(u.path.join("::")),"freshener import "+u.local);
  need(!paths.size&&!d.modules.length&&["Default","FnOnce","drop","Some","None"].every(n=>s.prelude(n)),"freshener prelude");
  const fx=s.find(["FxHashMap"]);
  need(fx?.hashMap||fx?.owner.id==="rustc_data_structures::fx","hash table");
  if(!fx.hashMap)signature(fx.owner,"pub use rustc_hash::{FxBuildHasher,FxHashMap,FxHashSet,FxHasher};");
  const infer=definition(s,"InferCtxt","struct","rustc_infer::infer");
  signature(infer,"pub tcx:TyCtxt<'tcx>,");
  signature(infer,"pub inner:RefCell<InferCtxtInner<'tcx>>,");
  signature(infer,"fn type_variables(&mut self)->type_variable::TypeVariableTable<'_,'tcx>");
  const table=infer.child("type_variable");
  signature(table,"fn root_var(&mut self,vid:ty::TyVid)->ty::TyVid");
  signature(table,"fn probe(&mut self,vid:ty::TyVid)->TypeVariableValue<'tcx>");
  signature(table,"fn known(&self)->Option<Ty<'tcx>>");
  signature(infer.child("unify_key"),"fn known(&self)->Option<ty::Const<'tcx>>");
  signature(infer.child("unify_key"),"pub vid:ty::ConstVid,");
  for(const [name,key] of [["const","ConstVidKey<'tcx>"],["int","ty::IntVid"],["float","ty::FloatVid"]])
    signature(infer,`fn ${name}_unification_table(&mut self)->UnificationTable<'_,'tcx,${key}>`);
  definition(s,"bug","macro","rustc_span::macros");
  const fold=definition(s,"TypeFolder","trait","rustc_type_ir::fold");
  for(const n of ["TypeFoldable","TypeSuperFoldable"])definition(s,n,"trait",fold.id);
  const visitor=definition(s,"TypeVisitableExt","trait","rustc_type_ir::visit");
  for(const n of ["has_infer","has_erasable_regions"])signature(visitor,"fn "+n+"(&self)->bool");
  const ty=definition(s,"Ty","struct","rustc_middle::ty");
  const context=definition(s,"TyCtxt","struct",ty.id+"::context");
  signature(context,"fn intern_infer(&self,infer:ty::InferTy)->Ty<'tcx>");
  const variants=definition(s,"ty::InferTy","enum","rustc_type_ir::ty_kind");
  const consts=definition(s,"ty::InferConst","enum","rustc_type_ir::const_kind");
  const region=s.variant(["ty","ReBound"])?.owner;
  need(region?.id==="rustc_type_ir::region_kind","region tags");
  signature(variants,"pub enum InferTy{TyVar(TyVid),IntVar(IntVid),FloatVar(FloatVid),FreshTy(u32),FreshIntTy(u32),FreshFloatTy(u32),}");
  signature(variants,"pub enum IntVarValue{Unknown,IntType(IntTy),UintType(UintTy),}");
  signature(variants,"pub enum FloatVarValue{Unknown,Known(FloatTy),}");
  signature(variants,"Infer(InferTy),");
  signature(consts,"pub enum InferConst{Var(ConstVid),Fresh(u32),}");
  signature(consts,"Infer(InferConst),");
  const sty=definition(s,"ty::TyKind","type",ty.id+"::sty");
  const alias=definition(s,"ty::Const","type",ty.id+"::consts");
  signature(alias,"pub type Const<'tcx>=ir::Const<TyCtxt<'tcx>>;");
  const ct=definition(alias,"ir::Const","struct","rustc_type_ir::sty::consts");
  const {spec,inputs}=folderMethods(ctx,fold);
  const t=freshTypes(ctx,sty),k=freshConsts(ctx,ct,consts);
  const model=ctx.provide(sty,"infer",`import type {TypeSuperFoldable} from "${spec}"
import type {Interner} from "${inputs}"
import {FloatTy,IntTy,UintTy} from "${t.ast}"
import {ConstTag,InferTag,type InferConst as Inference,type ConstKind as Creation} from "${k.input}"
import {Const as Factory} from "${k.spec}"
export type u32=number
export interface Ty extends TypeSuperFoldable<TyCtxt,Ty>{
    has_erasable_regions():boolean
    kind():{tag:Tag.Infer;value:ty.InferTy&Debug}|{tag:Exclude<Tag,Tag.Infer>}
    debug():string
}
export interface Debug{debug():string}
export interface Clauses extends TypeSuperFoldable<TyCtxt,Clauses>{}
export interface TyCtxt extends Interner<TyCtxt>{
    readonly Ty:Ty
    readonly Const:ty.Const
    readonly Clauses:Clauses
    readonly Region:ty.Region
    readonly lifetimes:{re_erased:ty.Region}
    readonly interners:{intern_infer(infer:ty.InferTy):Ty}
    readonly types:{
${t.fields}
    }
    mk_ct_from_kind(kind:Creation<this>):ty.Const
}
${variantTags(variants,"TyKind","Tag")}
${variantTags(variants,"InferTy","TagInfer")}
${variantTags(region,"RegionKind")}
${variantTags(variants,"IntVarValue","Integer")}
${variantTags(variants,"FloatVarValue","Float")}
type Signed=IntTy
type Unsigned=UintTy
type Floating=FloatTy
const integers=IntTy,unsigneds=UintTy,floats=FloatTy
export namespace ty{
    export type IntTy=Signed
    export type UintTy=Unsigned
    export type FloatTy=Floating
    export const IntTy=integers,UintTy=unsigneds,FloatTy=floats
${t.matchers}
    export const IntVarValue=Integer,FloatVarValue=Float
    export const {ReEarlyParam,ReLateParam,ReError,ReBound,RePlaceholder,ReVar,ReStatic,ReErased}=RegionKind
    export const {Infer,Bound,Placeholder}=Tag
    export type InferTy={readonly tag:TagInfer;readonly vid:u32}
    export const V=TagInfer
    export const {FreshTy,FreshIntTy,FreshFloatTy}=V
    export namespace Fresh {
        export function Ty(vid:u32){return {tag:V.FreshTy,vid}}
        export function IntTy(vid:u32){return {tag:V.FreshIntTy,vid}}
        export function FloatTy(vid:u32){return {tag:V.FreshFloatTy,vid}}
    }
    export function TyVar(vid:u32){return {tag:V.TyVar,vid}}
    export function IntVar(vid:u32){return {tag:V.IntVar,vid}}
    export function FloatVar(vid:u32){return {tag:V.FloatVar,vid}}
    export interface Region{kind():{tag:RegionKind}}
    export type InferConst=Inference
    export const ConstVar=InferTag.Var
    export const InferConst={
        Var(vid:u32){return {tag:InferTag.Var,vid}},
        Fresh(vid:u32){return {tag:InferTag.Fresh,vid}}
    }
    export interface Const extends TypeSuperFoldable<TyCtxt,Const>{
        kind():{tag:ConstTag.Infer;value:Inference}|{tag:Exclude<ConstTag,ConstTag.Infer>}
        debug():string
    }
    export const Const=Factory,ConstKind=ConstTag
}
type IntValue={tag:Integer.IntType;ty:IntTy}|{tag:Integer.UintType;ty:UintTy}|{tag:Integer.Unknown}
type FloatValue={tag:Float.Known;ty:FloatTy}|{tag:Float.Unknown}
// An explicit drop ends the borrow before recursively folding the
// result. The implicit scope cleanup must not release it a second time.
export abstract class Borrow implements Disposable{
    private held=true
    protected abstract release():void
    drop(){if(this.held){this.held=false;this.release()}}
    [Symbol.dispose](){this.drop()}
}
export interface Inner extends Borrow{
    type_variables():{root_var(v:u32):u32;probe(v:u32):{known():Ty|null}}
    const_unification_table():{find(v:u32):{vid:u32};probe_value(v:u32):{known():ty.Const|null}}
    int_unification_table():{find(v:u32):u32;probe_value(v:u32):IntValue}
    float_unification_table():{find(v:u32):u32;probe_value(v:u32):FloatValue}
}
export interface InferCtxt{tcx:TyCtxt;inner:{borrow_mut():Inner}}
export function drop(inner:Inner){inner.drop()}
`);
  ctx.provide(s,"inputs",`import type {Ty as Value} from "${model}"
import {Ty as Factory} from "${t.spec}"
export type Ty=Value
export const Ty=Factory
export {ty,drop,type TyCtxt,type InferCtxt,type Debug} from "${model}"
export {TypeFolder,type TypeFoldable,type TypeSuperFoldable} from "${spec}"
export type {TypeVisitable as TypeVisitableExt} from "${inputs}"
export {TaggedMap as FxHashMap,TaggedMap as Default,TaggedEntry as Entry} from "@rc2ts/collections/tagged";
// Separate one-argument closure sites for type, integer and float.
export type FnOnce<T>={t:(n:number)=>T}|{i:(n:number)=>T}|{f:(n:number)=>T}
export function FnOnce<T>(fn:FnOnce<T>,n:number){
    if("t" in fn)return fn.t(n)
    if("i" in fn)return fn.i(n)
    return fn.f(n)
}
export {panic as bug,u32} from "@rc2ts/compat"
`);
}
