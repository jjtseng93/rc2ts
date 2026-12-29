import {basename} from "node:path";
import {read} from "./choice-head";
import {constantCreation} from "./constant-folders";
import {definition} from "./expansion-bridge";
import {folderMethods} from "./folder-methods";
import {signature,variantTags} from "./lint-handler";
import {diagnosticValues} from "./nested-diagnostics";
import {members} from "./receiver-types";
import type {RecordIndex,RecordScope} from "./record-index";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";
import type {Directives} from "./use";

type Constructor={variant:string;method:string};
function constructors(ctx:RecordIndex,sty:RecordScope,context:RecordScope,arms:Constructor[],checked:boolean){
  const kinds=definition(sty,"ir::TyKind","enum","rustc_type_ir::ty_kind");
  signature(sty,"pub type TyKind<'tcx>=ir::TyKind<TyCtxt<'tcx>>;");
  signature(sty,"pub fn kind(self)->TyKind<'tcx>");
  signature(kinds,"Param(I::ParamTy),");
  signature(context,"pub fn debug_assert_args_compatible(self,def_id:DefId,args:ty::GenericArgs<'tcx>)");
  signature(context.parent?.()?.child("util"),"pub fn typeck_root_def_id(self,def_id:DefId)->DefId");
  const pending=new Map(arms.map(a=>[a.method,a.variant]));
  need(pending.size===arms.length&&!pending.has("new_error"),"unique constructors");
  pending.set("new_error","Error");
  const sources:string[]=[],methods:string[]=[],borrow:string[]=[];
  for(const {row} of sty.source().implementations){
    const open=row.indexOf("{");
    if(row.slice(0,open).join("")!=="impl<'tcx>Ty<'tcx>")continue;
    for(const m of members(row,open)){
      const name=m.row[m.start+1],variant=pending.get(name);
      if(!variant)continue;
      need(m.vis==="pub"&&m.attrs.every(attr=>attr.join("")==="inline"),"visible constructor");
      pending.delete(name);
      sources.push(m.row.join(" "));
      if(variant==="Error"){
        read(m.row.slice(m.start),"fn new_error(tcx:TyCtxt<'tcx>,guar:ErrorGuaranteed)->Ty<'tcx>{tcx.interners.intern_error(guar)}");
        signature(context,"pub(super) fn intern_error(&self,error:rustc_errors::ErrorGuaranteed)->Ty<'tcx>");
        methods.push(`    new_error(tcx:TyCtxt,guar:ErrorGuaranteed):Value{
        return tcx.interners.intern_error(guar)
    }`);
        continue;
      }
      const witness=variant==="CoroutineWitness",id=witness?"Coroutine":variant;
      need(["Closure","CoroutineClosure","Coroutine"].includes(id),"nominal constructor");
      signature(kinds,variant+"(I::"+id+"Id,I::GenericArgs),");
      const suffix=variant.replace(/([a-z])([A-Z])/g,"$1_$2").toLowerCase();
      const fn="intern_"+suffix;
      const check=witness?"if cfg!(debug_assertions){tcx.debug_assert_args_compatible(tcx.typeck_root_def_id(def_id),@args);}":
        "tcx.debug_assert_args_compatible(def_id,@args);";
      const {args:[arg]}=read(m.row.slice(m.start),`fn ${name}(tcx:TyCtxt<'tcx>,def_id:DefId,@args:GenericArgs<'tcx>,)->Ty<'tcx>{
        ${check}
        tcx.interners.${fn}(def_id,@args)
      }`);
      signature(context,`pub(super) fn ${fn}(&self,def_id:DefId,args:ty::GenericArgs<'tcx>${witness?",":""})->Ty<'tcx>`);
      methods.push(`    ${name}(tcx:TyCtxt,def_id:DefId,${arg}:GenericArgs):Value{
${witness&&!checked?"":"        tcx.debug_assert_args_compatible("+(witness?"tcx.typeck_root_def_id(def_id)":"def_id")+","+arg+");\n"}        return tcx.interners.${fn}(def_id,${arg})
    }`);
      borrow.push(`        ${fn}(def_id:DefId,args:GenericArgs):Ty;`);
    }
  }
  need(!pending.size,"missing constructors");
  const file=basename(sty.file,".rs");
  const code=`import type {Ty as Value,TyCtxt,DefId,GenericArgs,ErrorGuaranteed} from "./${file}.nominal"
export const Ty={
${methods.join(",\n")}
}
`;
  const source=`use rustc_errors::ErrorGuaranteed; use rustc_hir::def_id::DefId; use crate::ty::{GenericArgs,Ty,TyCtxt};
    impl<'tcx> Ty<'tcx>{${sources.join("\n")}}`;
  checkSimilarity(sty.id+"::Ty",source,code);
  return {factory:ctx.provide(sty,"construct",code),borrow:borrow.join("\n"),tags:variantTags(kinds,"TyKind","Tag")};
}

function regions(ctx:RecordIndex,owner:RecordScope){
  const interner=definition(owner,"Interner","trait","rustc_type_ir::interner");
  signature(interner,"fn intern_region(self,region_kind:RegionKind<Self>)->Region<Self>;");
  signature(owner,"pub fn kind(self)->RegionKind<I>");
  const kinds=definition(owner,"RegionKind","enum","rustc_type_ir::region_kind");
  signature(kinds,"ReError(I::ErrorGuaranteed),");
  const sig="pub fn new_error(interner:I,guar:I::ErrorGuaranteed)->Self{interner.intern_region(RegionKind::ReError(guar))}";
  const entries=owner.source().implementations.filter(({row})=>row.slice(0,row.indexOf("{")).join("")==="impl<I:Interner>Region<I>");
  need(entries.length===1,"Region inherent impl");
  const row=entries[0].row;
  const entry=[...members(row,row.indexOf("{"))].find(m=>m.row[m.start+1]==="new_error");
  need(entry,"region error");
  read(entry.row,"#[track_caller] "+sig);
  const source="use crate::{Interner,RegionKind};impl<I:Interner>Region<I>{"+entry.row.join(" ")+"}";
  const code=`import {Interner,RegionKind} from "./${basename(owner.file,".rs")}.err"
export class Region{
    static new_error<I extends Interner>(interner:I,guar:I["ErrorGuaranteed"]){
        return interner.intern_region(RegionKind.ReError(guar))
    }
}
`;
  checkSimilarity(owner.id+"::Region",source,code);
  const tags=variantTags(kinds,"RegionKind","RegionTag");
  need(tags.split(",").length===9,"exhaustive region arms");
  const input=ctx.provide(owner,"err",`${tags}
export interface Interner{
    readonly Region:unknown;
    readonly ErrorGuaranteed:object;
    intern_region(kind:Creation<this>):this["Region"];
}
export type Creation<I extends Interner>={tag:RegionTag.ReError;guar:I["ErrorGuaranteed"]};
export const RegionKind={
    ReError<E extends object>(guar:E){return {tag:RegionTag.ReError as const,guar}}
};
`);
  return {input,spec:ctx.provide(owner,"error",code)};
}

export function remapInputs(ctx:RecordIndex,d:Directives,arms:Constructor[],diag:string,checked:boolean){
  const s=ctx.scope;
  const imports=new Set(["rustc_data_structures::fx::FxHashMap","rustc_span::def_id::DefId","rustc_span::Span","rustc_span::bug",
    "tracing::debug","tracing::instrument","tracing::trace","crate::diagnostics::"+diag,"crate::ty",
    ...["GenericArg","GenericArgKind","Ty","TyCtxt","TypeFoldable","TypeFolder","TypeSuperFoldable"].map(k=>"crate::ty::"+k)]);
  for(const u of d.uses)need(!u.glob&&!u.extern&&!u.vis&&u.local===u.path.at(-1)&&imports.delete(u.path.join("::")),"remap import "+u.local);
  need(!imports.size&&!d.modules.length&&["panic","assert","format","None","Some"].every(n=>s.prelude(n)),"remap imports");
  definition(s,"DefId","struct","rustc_span::def_id");
  definition(s,"Span","struct","rustc_span::span_encoding");
  const fx=s.find(["FxHashMap"]);
  need(fx?.hashMap||fx?.owner.id==="rustc_data_structures::fx","hash table");
  if(!fx.hashMap)signature(fx.owner,"pub use rustc_hash::{FxBuildHasher,FxHashMap,FxHashSet,FxHasher};");
  const ty=definition(s,"Ty","struct","rustc_middle::ty");
  signature(ty,"pub use rustc_type_ir::*;");
  const context=definition(s,"TyCtxt","struct",ty.id+"::context");
  signature(context,"pub fn mk_args_from_iter<I,T>(self,iter:I)->T::Output");
  signature(ty.parent?.()?.child("queries"),"query generics_of(key:DefId)->&'tcx ty::Generics");
  const args=definition(s,"GenericArg","struct",ty.id+"::generic_args");
  definition(s,"ty::GenericArgs","struct",args.id);
  definition(s,"GenericArgKind","type",args.id);
  signature(args,"pub fn kind(self)->GenericArgKind<'tcx>");
  signature(args,"pub type GenericArgKind<'tcx>=rustc_type_ir::GenericArgKind<TyCtxt<'tcx>>;");
  signature(args,"fn fold_with<F:TypeFolder<TyCtxt<'tcx>>>(self,folder:&mut F)->Self");
  const argKind=definition(s,"rustc_type_ir::GenericArgKind","enum","rustc_type_ir::generic_arg");
  signature(argKind,"pub enum GenericArgKind<I:Interner>{Lifetime(Region<I>),Type(I::Ty),Const(Const<I>),}");
  const ir=argKind.parent?.();
  signature(ir,"pub use TyKind::*;");
  signature(ir,"pub use RegionKind::*;");
  const aliases=definition(s,"ty::Const","type",ty.id+"::consts");
  definition(s,"ty::ConstKind","type",aliases.id);
  signature(aliases,"pub type Const<'tcx>=ir::Const<TyCtxt<'tcx>>;");
  const ct=definition(aliases,"ir::Const","struct","rustc_type_ir::sty::consts");
  signature(ct,"pub fn kind(self)->ConstKind<I>");
  signature(definition(aliases,"ir::ConstKind","enum","rustc_type_ir::const_kind"),"Param(I::ParamConst),");
  const r=definition(s,"ty::Region","type",ty.id+"::region");
  signature(r,"pub type Region<'tcx>=IrRegion<TyCtxt<'tcx>>;");
  const reg=definition(s,"rustc_type_ir::Region","struct","rustc_type_ir::sty");
  definition(s,diag,"struct","rustc_middle::diagnostics");
  signature(aliases,"pub type ConstKind<'tcx>=ir::ConstKind<TyCtxt<'tcx>>;");
  const key=definition(s,"rustc_type_ir::OpaqueTypeKey","struct","rustc_type_ir::opaque_ty");
  signature(key,"pub struct OpaqueTypeKey<I:Interner>{pub def_id:I::LocalOpaqueTyId,pub args:I::GenericArgs,}");
  const folder=definition(s,"TypeFolder","trait","rustc_type_ir::fold");
  definition(s,"TypeFoldable","trait",folder.id);
  definition(s,"TypeSuperFoldable","trait",folder.id);
  const base=folderMethods(ctx,folder),make=constantCreation(ctx,ct),region=regions(ctx,reg);
  const sty=definition(s,"ty::TyKind","type",ty.id+"::sty");
  const {factory,borrow,tags}=constructors(ctx,sty,context,arms,checked);
  const diagnostic=diagnosticValues(s,"",new Map([[diag,["ct","span"]]]));
  // Keep borrowed payloads uniform under merged argument maps. A caller
  // supplies the actual interned data and Debug; no compiler arms are
  // implemented in these optional TS storage layouts.
  const spec=ctx.provide(sty,"nominal",`import type {TypeSuperFoldable,TypeFoldable} from "${base.spec}"
import type {Interner} from "${base.inputs}"
import type {ConstKind as CtCreation,ConstTag} from "${make.input}"
import type {Creation,RegionTag} from "${region.input}"
import type {Const as PackedConst,Region as PackedRegion} from "types/rustc_type_ir"
import type {Variance} from "enum:rustc_type_ir::Variance"
export type DefId=bigint
export type Span=bigint
export type ErrorGuaranteed=object
${tags}
${variantTags(argKind,"GenericArgKind")}
export abstract class ArgSlots<const K extends GenericArgKind,V0,V1,V2>{
    constructor(readonly tag:K,readonly v0:V0,readonly v1:V1,readonly v2:V2){}
    abstract debug():string
}
export class KindSlots<const K extends Tag,A,P>{
    constructor(readonly tag:K,readonly def_id:DefId,readonly args:A,readonly param:P){}
}
export interface GenericArgs {iter():readonly GenericArg[]}
type ArgKind=(
    {tag:GenericArgKind.Type;v1:Ty}|
    {tag:GenericArgKind.Const;v2:Const & PackedConst<TyCtxt>}|
    {tag:GenericArgKind.Lifetime;v0:Region & PackedRegion<TyCtxt>}
)&{debug():string}
export interface GenericArg {
    kind():ArgKind
    fold_with(folder:import("${base.spec}").TypeFolder<TyCtxt>):GenericArg
}
type Kind={tag:${arms.map(a=>"Tag."+a.variant).join("|")};def_id:DefId;args:GenericArgs}|
    {tag:Tag.Param;param:object}|{tag:Exclude<Tag,Tag.Param|${arms.map(a=>"Tag."+a.variant).join("|")}>}
export interface Ty extends TypeSuperFoldable<TyCtxt,Ty>{
    kind():Kind
    into():GenericArg
    to_string():string
}
export interface Const extends TypeSuperFoldable<TyCtxt,Const>{
    kind():{tag:ConstTag}
    into():GenericArg
    to_string():string
}
export interface Region{
    kind():{tag:RegionTag}
    into():GenericArg
    to_string():string
    debug():string
}
export interface Clauses extends TypeSuperFoldable<TyCtxt,Clauses>{}
${diagnostic}export {diagnostics as Errors}
interface Builder{
    with_span_label(span:Span,msg:string):Builder
    emit_err():ErrorGuaranteed
}
export interface TyCtxt extends Interner<TyCtxt>{
    readonly Ty:Ty
    readonly Const:Const
    readonly Region:Region
    readonly Clauses:Clauses
    readonly GenericArg:GenericArg
    readonly GenericArgs:GenericArgs
    readonly LocalOpaqueTyId:{into():unknown}
    readonly ErrorGuaranteed:ErrorGuaranteed
    readonly lifetimes:{re_static:Region}
    readonly interners:{
        intern_error(guar:ErrorGuaranteed):Ty;
${borrow}
    }
    intern_region(kind:Creation<this>):Region
    mk_ct_from_kind(kind:CtCreation<this>):Const
    mk_args_from_iter(args:readonly GenericArg[]|{next():GenericArg|null}):GenericArgs
    variances_of(id:unknown):{iter():readonly Variance[]}
    generics_of(def_id:DefId):{parent_count:number}
    debug_assert_args_compatible(def_id:DefId,args:GenericArgs):void
    typeck_root_def_id(def_id:DefId):DefId
    dcx():{struct_span_err(span:Span,msg:string):Builder;emit_err(err:Diagnostic):ErrorGuaranteed}
}
`);
  ctx.provide(s,"remap",`import {Tag,GenericArgKind,Errors,type Ty as Value} from "${spec}"
import {RegionTag} from "${region.input}"
import {Region as Regions} from "${region.spec}"
import {ConstTag} from "${make.input}"
import {Const as Constants} from "${make.spec}"
import {Ty as Types} from "${factory}"
export type {DefId,Span,TyCtxt,GenericArg} from "${spec}"
export {Tag,GenericArgKind}
export type Ty=Value
export const Ty=Types
export type FxHashMap<K,V>=ReadonlyMap<K,V>
export const ${diag}=Errors.${diag}
export {TypeFolder,type TypeFoldable,type TypeSuperFoldable} from "${base.spec}"
export {assert,panic,panic as bug,trace,debug,instrument} from "@rc2ts/host"
export namespace ty{
    export type GenericArgs=import("${spec}").GenericArgs
    export type Region=import("${spec}").Region
    export type Const=import("${spec}").Const
    export const Region=Regions, Const=Constants, ConstKind=ConstTag
    export const {ReEarlyParam,ReStatic,ReBound,ReErased,ReError,RePlaceholder,ReLateParam,ReVar}=RegionTag
}
`);
  return ctx.link(key);
}
