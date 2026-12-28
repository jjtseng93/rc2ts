// Project typed placeholder constructors from their defining impls, not
// from the aliases that re-export them through rustc_middle::ty.
import {basename} from "node:path";
import {bind,print} from "./choice-head";
import {definition} from "./expansion-bridge";
import {signature,variantTags} from "./lint-handler";
import {members} from "./receiver-types";
import type {RecordIndex,RecordScope} from "./record-index";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";

function method(owner:RecordScope,head:string,pattern:string){
  const found=[];
  for(const {row} of owner.source().implementations){
    const start=row.indexOf("{");
    if(!bind(row.slice(0,start),head))continue;
    for(const m of members(row,start)){
      const a=m.vis==="pub"&&bind(m.row.slice(m.start-1),pattern);
      if(a&&m.attrs.every(t=>t.join("")==="inline"))found.push({a,rust:m.row.join(" ")});
    }
  }
  need(found.length===1,"placeholder constructor "+head+" "+pattern);
  return found[0];
}

export function placeholders(ctx:RecordIndex){
  const s=ctx.scope,ir="rustc_type_ir",middle="rustc_middle::ty";
  const result:{owner:RecordScope;rust:string;ts:string;report:ReturnType<typeof checkSimilarity>;spec:string}[]=[];
  function emit(owner:RecordScope,rust:string,ts:string){
    const report=checkSimilarity(owner.id+"::placeholder",rust,ts);
    const spec=ctx.provide(owner,"placeholder",ts);
    result.push({owner,rust,ts,report,spec});
    return spec;
  }
  function alias(name:string,kind:string){
    const sty=definition(s,"ty::"+name,"type",middle+"::sty");
    signature(sty,"pub type "+name+"<'tcx>=ir::"+name+"<TyCtxt<'tcx>>;");
    return definition(sty,"ir::"+name,kind,ir+"::binder");
  }
  const sty=definition(s,"ty::Binder","type",middle+"::sty");
  signature(sty,"pub type Binder<'tcx,T>=ir::Binder<TyCtxt<'tcx>,T>;");
  const binder=definition(sty,"ir::Binder","struct",ir+"::binder");
  signature(binder,"pub fn skip_binder(self)->T");
  signature(binder,"pub fn as_ref(&self)->Binder<I,&T>");
  definition(binder,"Interner","trait",ir+"::interner");
  const universe=definition(binder,"UniverseIndex","struct",ir);
  definition(s,"ty::UniverseIndex","struct",ir);
  signature(universe,"pub const ROOT:UniverseIndex=UniverseIndex::ZERO;");
  signature(universe,"pub fn is_root(self)->bool{self==Self::ROOT}");
  need(universe.find(["UniverseIndex"])?.indexType&&binder.find(["ty","BoundVar"])?.indexType,"newtype indices");
  signature(binder,"pub struct Placeholder<I:Interner,T>{#[lift(identity)] pub universe:UniverseIndex,pub bound:T,#[type_foldable(identity)]#[type_visitable(ignore)] _tcx:PhantomData<fn()->I>,}");
  signature(binder,"pub struct BoundRegion<I:Interner>{#[lift(identity)] pub var:ty::BoundVar,pub kind:BoundRegionKind<I>,}");
  signature(binder,"pub struct BoundTy<I:Interner>{#[lift(identity)] pub var:ty::BoundVar,pub kind:BoundTyKind<I>,}");
  signature(binder,"pub struct BoundConst<I:Interner>{pub var:ty::BoundVar,#[derive_where(skip(Debug))] pub _tcx:PhantomData<fn()->I>,}");
  alias("BoundTyKind","enum");
  signature(binder,"pub enum BoundTyKind<I:Interner>{Anon,Param(I::DefId),}");
  signature(binder,"use std::marker::PhantomData;");
  const input=ctx.provide(binder,"bounds",`import type { PhantomData } from "@rc2ts/host";
${variantTags(binder,"BoundTyKind")}
export type UniverseIndex = number;
export type BoundVar = number;
export interface BoundRegion<I> { var:number; kind:I extends {BoundRegionKind:infer K}?K:never }
export interface BoundTy<I> { var:number; kind:BoundTyKind.Anon | { tag:BoundTyKind.Param;id:I extends {DefId:infer D}?D:never } }
export interface Placeholder<I,T> { universe:UniverseIndex; bound:T; readonly _tcx:PhantomData<()=>I> }
export interface Binder<I,T> { as_ref():Binder<I,T>; skip_binder():T }
`);
  const rust=["use crate::{self as ty,UniverseIndex,Interner};use std::marker::PhantomData;"],
    ts=[`import { PhantomData } from "@rc2ts/host";
import type * as ty from "./${basename(binder.file,".rs")}.bounds";`];
  for(const [name,bound] of [["PlaceholderRegion","BoundRegion"],["PlaceholderType","BoundTy"],["PlaceholderConst","BoundConst"]]){
    alias(name,"type");alias(bound,"struct");
    const type="pub type "+name+"<I>=ty::Placeholder<I,"+bound+"<I>>;";
    signature(binder,type);
    const head="impl<I:Interner>"+name+"<I>";
    const f=method(binder,head,"pub fn new(@ui:UniverseIndex,bound:"+bound+"<I>)->Self{Self{universe:@ui,bound,_tcx:PhantomData}}");
    rust.push(type,head+"{"+f.rust+"}");
    const param=bound==="BoundConst"?bound:"ty."+bound;
    ts.push(print(f.a,`export type ${name}<I> = ty.Placeholder<I, ${param}<I>>;
export const ${name} = class {
    static new<I>(@ui: ty.UniverseIndex, bound: ${param}<I>) {
        return { universe: @ui, bound, _tcx: PhantomData }
    }
};`));
  }
  // Bun joins the possible shapes of .bound. Give its three payloads
  // the same storage slots. A const has no kind and can only store
  // undefined in that slot. Preserve its genuine phantom field too.
  const bc="impl<I:Interner>BoundConst<I>";
  const init=method(binder,bc,"pub fn new(var:ty::BoundVar)->Self{Self{var,_tcx:PhantomData}}");
  rust.push(binder.source().items.get("BoundConst")!.row.join(" "),bc+"{"+init.rust+"}");
  ts.push(`export interface BoundConst<I> { var:ty.BoundVar; _tcx:PhantomData<()=>I>; kind:undefined }
export const BoundConst = class {
    static new<I>(index:ty.BoundVar):BoundConst<I> {
        return { var:index, kind:undefined, _tcx:PhantomData }
    }
};`);
  const constructors=emit(binder,rust.join(" "),ts.join("\n")+"\n");
  function intern(name:"Region"|"Const"){
    const ct=name==="Const",kind=name+"Kind",variant=ct?"Placeholder":"RePlaceholder",alias="Placeholder"+name;
    const via=definition(s,"ty::"+name,"type",middle+(ct?"::consts":"::region"));
    signature(via,"pub type "+name+"<'tcx>="+(ct?"ir::":"Ir")+name+"<TyCtxt<'tcx>>;");
    const binding=via.find(ct?["ir",name]:["Ir"+name]);
    need(binding?.name===name&&binding.kind==="struct"&&binding.owner.id===ir+"::sty"+(ct?"::consts":""),"type alias "+name);
    const owner=binding.owner,cx=definition(owner,"Interner","trait",ir+"::interner");
    const enumeration=definition(owner,kind,"enum",ir+"::"+name.toLowerCase()+"_kind");
    signature(enumeration,variant+"("+(ct?"ty::":"")+alias+"<I>),");
    definition(owner,alias,"type",binder.id);
    const head="impl<I:Interner>"+name+"<I>";
    signature(cx,ct?"fn mk_ct_from_kind(self,kind:ConstKind<Self>)->Const<Self>;":"fn intern_region(self,region_kind:RegionKind<Self>)->Region<Self>;");
    const make=ct?method(owner,head,"pub fn new(@i:I,@kind:ConstKind<I>)->Self{@i.mk_ct_from_kind(@kind)}"):undefined;
    const f=method(owner,head,"pub fn new_placeholder(@i:I,@p:"+alias+"<I>)->Self{"+(ct?"Self::new(@i,":"@i.intern_region(")+kind+"::"+variant+"(@p))}");
    const tag=name+"Tag";
    const contract=ctx.provide(owner,"placeholder_kind",`import type { ${alias} } from "${constructors}";
export type { ${alias} } from "${constructors}";
${variantTags(enumeration,kind,tag)}
export interface Interner<I> {
    readonly ${name}:I extends {${name}:infer V}?V:never;
    ${ct?"mk_ct_from_kind":"intern_region"}(kind:${kind}<I>):Interner<I>["${name}"];
}
export type ${kind}<I> = {tag:${tag}.${variant};placeholder:${alias}<I>};
export const ${kind} = {
    ${variant}<I>(placeholder:${alias}<I>){return {tag:${tag}.${variant} as const,placeholder}}
};
`);
    const rust="use crate::{Interner,"+alias+","+kind+"};"+head+"{"+(make?.rust??"")+f.rust+"}";
    const spec=emit(owner,rust,`import { Interner, ${alias}, ${kind} } from "./${basename(owner.file,".rs")}.placeholder_kind";
export class ${name} {
`+(make?print(make.a,`    static new<I>(@i:Interner<I>, @kind:ConstKind<I>): Interner<I>["Const"] {
        return @i.mk_ct_from_kind(@kind)
    }
`):"")+print(f.a,`    static new_placeholder<I>(@i:Interner<I>, @p:${alias}<I>): Interner<I>["${name}"] {
        return ${ct?"Const.new(@i, ":"@i.intern_region("}${kind}.${variant}(@p))
    }
}
`));
    return {spec,contract};
  }
  const region=intern("Region"),constant=intern("Const");

  const context=definition(s,"TyCtxt","struct",middle+"::context");
  signature(context,"pub placeholder_root_anons:Vec<Ty<'tcx>>,");
  signature(context,"pub(super)fn intern_placeholder(&self,placeholder:ty::PlaceholderType<'tcx>)->Ty<'tcx>");
  const head="impl<'tcx>Ty<'tcx>";
  const ty=method(sty,head,`pub fn new_placeholder(@cx:TyCtxt<'tcx>,@p:ty::PlaceholderType<'tcx>)->Ty<'tcx>{
    if @p.universe.is_root()&&@p.bound.kind==ty::BoundTyKind::Anon
    &&let Some(@value)=@cx.types.placeholder_root_anons.get(@p.bound.var.as_usize()).copied(){
      @value
    }else{@cx.interners.intern_placeholder(@p)}
  }`);
  const lookup=ctx.provide(sty,"placeholder_types",`import type { PlaceholderType } from "${constructors}";
export type { PlaceholderType } from "${constructors}";
export { BoundTyKind } from "${input}";
export interface TyCtxt<I> {
    readonly Ty:I extends {Ty:infer T extends object}?T:never;
    readonly types:{placeholder_root_anons:readonly TyCtxt<I>["Ty"][]};
    readonly interners:{intern_placeholder(p:PlaceholderType<I>):TyCtxt<I>["Ty"]};
}
`);
  const typed=emit(sty,"use crate::ty::{self,Ty,TyCtxt};"+head+"{"+ty.rust+"}",`import * as ty from "./${basename(sty.file,".rs")}.placeholder_types";
export class Ty {
`+print(ty.a,`    static new_placeholder<tcx>(@cx:ty.TyCtxt<tcx>, @p:ty.PlaceholderType<tcx>) {
        if (@p.universe === 0 && @p.bound.kind === ty.BoundTyKind.Anon) {
            let @value = @cx.types.placeholder_root_anons[@p.bound.var];
            if (@value !== undefined) return @value;
        }
        return @cx.interners.intern_placeholder(@p)
    }
}
`));
  const types=definition(s,"Ty","struct",middle);
  const exports=ctx.provide(types,"placeholders",`export type { Binder, BoundRegion, BoundTy, UniverseIndex } from "${input}";
export { BoundConst, PlaceholderConst, PlaceholderRegion, PlaceholderType } from "${constructors}";
export { Region } from "${region.spec}";
export { Const } from "${constant.spec}";
export { Ty } from "${typed}";
`);
  return {result,constructors,region,constant,typed,lookup,exports};
}
