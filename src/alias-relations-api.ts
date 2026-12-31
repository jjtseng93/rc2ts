import {basename,dirname,relative} from "node:path";
import {mappedConstructor} from "./constructor-map";
import {bind,inside,read} from "./choice-head";
import {definition} from "./expansion-bridge";
import {parts} from "./item-syntax";
import {signature} from "./lint-handler";
import {members} from "./receiver-types";
import type {RecordIndex,RecordScope} from "./record-index";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";
import type {Directives,ResolveUse} from "./use";

function imports(s:RecordScope,resolve:ResolveUse,d:Directives){
  const paths=["std::debug_assert_matches","derive_where::derive_where",
    ...["Decodable_NoContext","Encodable_NoContext","StableHash_NoContext"].map(k=>"rustc_macros::"+k),
    ...["GenericTypeVisitable","Lift_Generic","TypeFoldable_Generic","TypeVisitable_Generic"].map(k=>"rustc_type_ir_macros::"+k),
    "crate::inherent","crate","crate::AliasTerm","crate::Const","crate::Interner"];
  need(!d.modules.length&&d.uses.length===paths.length,"alias imports");
  d.uses.forEach((u,i)=>{
    need(!u.vis&&u.path.join("::")===paths[i]&&(i===9?u.glob:!u.glob&&u.local===(i===10?"ty":u.path.at(-1))),"alias import "+u.local);
    if(i<1||i>8)return;
    const b=s.find(u.path),dep=resolve.deriveType?.(u);
    need(b?.kind==="macro"&&b.owner.id===u.path[0]&&dep&&dep.name===u.local&&dep.attribute===(i===1)&&
      (i===1||resolve.isDerive?.(u.local,[])),"verified derive "+u.local);
  });
  need(s.macro(["debug_assert_matches"])?.owner.id==="core::macros","assertion macro");
  const ty=definition(s,"Ty","trait","rustc_type_ir::inherent");
  definition(s,"GenericArgs","trait",ty.id);
  definition(s,"ty::TraitRef","struct","rustc_type_ir::predicate");
  signature(ty,"fn type_at(self, i: usize) -> I::Ty;");
  signature(ty,"fn new_alias(interner:I,is_rigid:ty::IsRigid,alias_ty:ty::AliasTy<I>)->Self;");
  const cx=definition(s,"Interner","trait","rustc_type_ir::interner");
  signature(cx,"fn projection_parent(self, def_id: Self::TraitAssocTermId) -> Self::TraitId;");
  signature(cx,"fn trait_ref_and_own_args_for_alias<'a>(self,def_id:Self::TraitAssocTermId,args:&'a Self::GenericArgs,)->(ty::TraitRef<Self>,Self::GenericArgsSlice<'a>);");
  signature(cx,"fn mk_args_from_iter<I,T>(self,args:I)->T::Output where I:Iterator<Item=T>,T:CollectAndApply<Self::GenericArg,Self::GenericArgs>;");
  signature(cx,"fn mk_ct_from_kind(self,kind:ConstKind<Self>)->Const<Self>;");
  signature(cx,"fn debug_assert_alias_term_args_compatible(self,term_kind:AliasTermKind<Self>,args:Self::GenericArgs,);");
  const alias=definition(s,"AliasTerm","type","rustc_type_ir::ty::alias");
  signature(alias,"pub struct Alias<I:Interner,K>{pub kind:K,pub args:I::GenericArgs,#[derive_where(skip(Debug))] #[type_visitable(ignore)] #[type_foldable(identity)] #[lift(identity)] pub(crate)_use_alias_new_instead:(),}");
  for(const k of ["AliasTerm","AliasTy","AliasConst"]){
    definition(s,"ty::"+k,"type",alias.id);
    signature(alias,`pub type ${k}<I> = Alias<I,${k}Kind<I>>;`);
  }
  const root=s.parent?.();
  signature(root,"pub use AliasTyKind::*;");
  const tys=definition(s,"ty::AliasTyKind","enum","rustc_type_ir::ty_kind");
  const cts=definition(s,"ty::AliasConstKind","enum","rustc_type_ir::const_kind");
  const consts=definition(s,"Const","struct","rustc_type_ir::sty::consts");
  definition(s,"ty::IsRigid","enum",tys.id);
  signature(tys,"pub enum IsRigid{Yes,No,}");
  signature(cts,"Alias(ty::IsRigid, ty::AliasConst<I>),");
  signature(consts,"pub struct Const<I:Interner>(pub I::InternedConstKind);");
  definition(consts,"ConstKind","enum",cts.id);
  definition(consts,"AliasConst","type",alias.id);
  definition(consts,"IsRigid","enum",tys.id);
  for(const owner of [tys,cts,consts])definition(owner,"Interner","trait",cx.id);
  return {tys,cts,consts};
}

function inherited(s:RecordScope,name:string,method:string){
  const found=[];
  for(const {row} of s.source().implementations){
    const start=row.indexOf("{");
    if(!bind(row.slice(0,start),`impl<I: Interner> ${name}<I>`))continue;
    for(const m of members(row,start))if(bind(m.row,method)||bind(m.row,"#[inline] "+method))found.push(m.row);
  }
  need(found.length===1,"constructor "+method);
  return found[0].join(" ");
}

function projectedMethods(owner:RecordScope,suffix:"Ty"|"Const"){
  const name="Alias"+suffix,tag=name+"Kind",method=suffix==="Ty"?"new_from_args":"new";
  const second=suffix==="Ty"?mappedConstructor(owner,{name,tag,context:"Interner",collect:"mk_args_from_iter",
    item:"GenericArg",output:"GenericArgs",base:method,convert:"ty.From"+suffix}):undefined;
  return {name,tag,method,second};
}

// Loading the executable conversion is necessary, but does not prove that
// every associated method of its Rust input was part of the projection.
export function projectedConstructor(owner:RecordScope,source:string,name:string,key:string){
  const suffix=(["Ty","Const"] as const).find(id=>"Alias"+id===name);
  if(!suffix)return false;
  const {method,second}=projectedMethods(owner,suffix);
  return source.includes("ty."+name+"."+method+"(")&&(method===key||second?.method===key);
}

function constructors(ctx:RecordIndex,owner:RecordScope,suffix:"Ty"|"Const",api:string){
  const {name,tag,method,second}=projectedMethods(owner,suffix);
  const paths=suffix==="Ty"?"use crate::ty::AliasTy;use crate::{self as ty,Interner};":"use crate::{self as ty,AliasConst,Interner};";
  definition(owner,name,"type","rustc_type_ir::ty::alias");
  const item=owner.source().items.get(tag)!;
  const row=item.row.slice(item.start-1);
  const fields=parts(inside(read(row,"pub enum "+tag+"<I:Interner>@@body").body)).map(part=>{
    const a=read(part,"@key{def_id:I::@id}");
    return a.key[0]+":"+a.id[0];
  });
  need(fields.join(",")===(suffix==="Ty"
    ?"Projection:TraitAssocTyId,Inherent:InherentAssocTyId,Opaque:OpaqueTyId,Free:FreeTyAliasId"
    :"Projection:TraitAssocConstId,InherentSelf:InherentAssocConstId,InherentImpl:InherentAssocConstId,Free:FreeConstAliasId,Anon:AnonConstId"),"alias payloads "+fields.join(","));
  const body=inherited(owner,name,`pub fn ${method}(interner:I,kind:${tag}<I>,args:I::GenericArgs)->${name}<I>{
        if cfg!(debug_assertions){interner.debug_assert_alias_term_args_compatible(kind.into(),args);}
        ${name}{kind,args,_use_alias_new_instead:()}
  }`);
  const rs=[paths,...row,`impl<I:Interner> ${name}<I>{`,body,second?.source??"","}"].join(" ");
  const ts=`import {Interner,ty,debug_assertions${second?",IntoIterator,Into":""}} from "${api}"
export type ${tag}<I extends Interner>=
${fields.map(f=>{const [key,id]=f.split(":");return '    |{tag:"'+key+'",def_id:I["'+id+'"]}'}).join("\n")}
export class ${name}{
    static ${method}<I extends Interner>(interner:I,kind:${tag}<I>,args:I["GenericArgs"],into:ty.From${suffix}<I>):ty.${name}<I>{
        if(debug_assertions)interner.debug_assert_alias_term_args_compatible(into(kind),args)
        return {kind,args,_use_alias_new_instead:undefined}
    }
${second?.code??""}}
`;
  checkSimilarity(owner.file+"#"+method,rs,ts);
  ctx.provide(owner,"construct",ts);
  return {path:ctx.relative(owner,"construct"),mapped:!!second};
}

function constFactory(ctx:RecordIndex,owner:RecordScope){
  const ctor=inherited(owner,"Const","pub fn new(interner:I,kind:ConstKind<I>)->Self{interner.mk_ct_from_kind(kind)}");
  const alias=inherited(owner,"Const","pub fn new_alias(interner:I,is_rigid:IsRigid,alias_const:AliasConst<I>)->Self{Self::new(interner,ConstKind::Alias(is_rigid,alias_const))}");
  const rs="use crate::{AliasConst, ConstKind, Interner, IsRigid};impl<I:Interner> Const<I>{"+ctor+" "+alias+"}";
  const path=relative(dirname(owner.file),ctx.scope.file).replace(/\.rs$/,".api");
  ctx.provide(owner,"api",`export {type Interner,ConstKind,type IsRigid,type AliasConst} from "${path.startsWith(".")?path:"./"+path}"\n`);
  const ts=`import {Interner,ConstKind,IsRigid,AliasConst} from "./${basename(owner.file,".rs")}.api"
export class Const{
    static new<I extends Interner>(interner:I,kind:ConstKind<I>){
        return interner.mk_ct_from_kind(kind)
    }
    static new_alias<I extends Interner>(interner:I,is_rigid:IsRigid,alias_const:AliasConst<I>){
        return Const.new(interner,ConstKind.Alias(is_rigid,alias_const))
    }
}
`;
  checkSimilarity(owner.file+"#new_alias",rs,ts);
  ctx.provide(owner,"construct",ts);
  return ctx.relative(owner,"construct");
}

// The factories consume Into as a static trait implementation, passed by
// the translated caller. No runtime import back to the calling module.
export function relationInputs(ctx:RecordIndex,resolve:ResolveUse,d:Directives){
  const s=ctx.scope,{tys,cts,consts}=imports(s,resolve,d);
  const debug=resolve.cfg?.has("debug_assertions")??true;
  need([tys,cts].every(owner=>dirname(owner.file)===dirname(s.file)),"sibling alias definitions");
  const api=ctx.relative(s,"api"),{path:ty,mapped}=constructors(ctx,tys,"Ty",api),{path:ct}=constructors(ctx,cts,"Const",api);
  const iterator=mapped?'export {IntoIterator} from '+JSON.stringify(ctx.runtimePath?.(s,"std-pull")??"@rc2ts/std-pull")+"\n":"";
  const into=mapped?" into<T>(value:Into<T>){return value.into()},\n":"";
  const factory=constFactory(ctx,consts);
  // A re-exported generic enum keeps the nominal type used by its
  // previously translated clients, including the recursive Alias alias.
  need(s.find(["crate","AliasTermKind"])?.owner===s,"same alias re-export");
  const brand=ctx.typeImport(s,["crate","AliasTermKind"],true);
  ctx.provide(s,"api",`interface Methods<I extends Interner>{Ty:{new_alias(interner:I,rigid:IsRigid,alias:ty.AliasTy<I>):I["Ty"]}}
type TyArg<T>={into_arg():T}
import type { AliasTermKind } from "${ctx.relative(s)}"
import type { AliasTermKind as Brand } from "${brand}"
export type AliasKind<I extends Interner,T>=Brand<I>&{[K in keyof T]:{tag:K}&T[K]}[keyof T]
type Unbranded<T>=T extends unknown?Omit<T,keyof Brand<Interner>>:never
export function alias<I extends Interner>(value:Unbranded<AliasTermKind<I>>):AliasTermKind<I>{
 return value as AliasTermKind<I>
}
import type { AliasTyKind as T } from "${ty}"
import type { AliasConstKind as C } from "${ct}"
export const debug_assertions=${debug}
export type Into<T>={into():T}
${iterator}type Debug={debug():string}
export type Args<T>={type_at(idx:number):T,iter():Sequence<Arg>}
export interface Arg{into():this}
export interface Sequence<T> extends Iterable<T>{chain(xs:Iterable<T>):Iterable<T>,skip(n:number):Iterable<T>}
export interface Interner{
 readonly Ty:Into<this['Term']>&TyArg<this["GenericArg"]>
 readonly GenericArgs:Args<this['Ty']>
 readonly GenericArg:Arg
 readonly Term:unknown
 readonly TraitId:unknown
 readonly TraitAssocTermId:unknown
 readonly InherentAssocTermId:unknown
 readonly FreeTermAliasId:unknown
 readonly TraitAssocTyId:Debug & Into<this['TraitAssocTermId']>
 readonly TraitAssocConstId:Debug & Into<this['TraitAssocTermId']>
 readonly InherentAssocTyId:Debug & Into<this['InherentAssocTermId']>
 readonly InherentAssocConstId:Debug & Into<this['InherentAssocTermId']>
 readonly FreeTyAliasId:Debug & Into<this['FreeTermAliasId']>
 readonly FreeConstAliasId:Debug & Into<this['FreeTermAliasId']>
 readonly OpaqueTyId:Debug
 readonly AnonConstId:Debug
 readonly GenericArgsSlice:unknown
 readonly TraitRef:unknown
 mk_args_from_iter(values:Iterable<this["GenericArg"]>):this["GenericArgs"]
 debug_assert_alias_term_args_compatible(kind:AliasTermKind<this>,args:this["GenericArgs"]):void
 projection_parent(id:this["TraitAssocTermId"]):this["TraitId"]
 trait_ref_and_own_args_for_alias(id:this["TraitAssocTermId"],args:this["GenericArgs"]):[this["TraitRef"],this["GenericArgsSlice"]]
 readonly types:Methods<this>
 mk_ct_from_kind(kind:ConstKind<this>):Const<this>
}
export type IsRigid=0|1
export type Const<I extends Interner>=Into<I["Term"]>
type RecordArgs<I extends Interner,K>={readonly kind:K,readonly args:I["GenericArgs"],readonly _use_alias_new_instead:undefined}
export type AliasConst<I extends Interner>=RecordArgs<I,C<I>>
export type ConstKind<I extends Interner>={tag:"Alias",is_rigid:IsRigid,alias_const:AliasConst<I>}
export const ConstKind={Alias<I extends Interner>(is_rigid:IsRigid,alias_const:AliasConst<I>):ConstKind<I>{return {tag:"Alias",is_rigid,alias_const}}}
export namespace ty{
 export type AliasTyKind<I extends Interner>=T<I>
 export type AliasConstKind<I extends Interner>=C<I>
 export type AliasTy<I extends Interner>=RecordArgs<I,T<I>>
 export type AliasConst<I extends Interner>=RecordArgs<I,C<I>>
 export type FromTy<I extends Interner>=(kind:T<I>)=>AliasTermKind<I>
 export type FromConst<I extends Interner>=(kind:C<I>)=>AliasTermKind<I>
 export type IsRigid=0|1
 export const IsRigid={Yes:0,No:1} as const
 export type TraitRef<I extends Interner>=I["TraitRef"]
 export class AliasTerm<I extends Interner>{
  readonly kind:AliasTermKind<I>
  readonly args:I["GenericArgs"]
  readonly _use_alias_new_instead:undefined
  constructor(fields:RecordArgs<I,AliasTermKind<I>>){this.kind=fields.kind;this.args=fields.args}
 }
 export const Projection="Projection",Inherent="Inherent",Opaque="Opaque",Free="Free"
 export const AliasTyKind={Projection,Inherent,Opaque,Free} as const
 export const AliasConstKind={Projection,InherentSelf:"InherentSelf",InherentImpl:"InherentImpl",Free,Anon:"Anon"} as const
}
export const Into={
${into} map<T>(values:Iterable<Into<T>>){const xs:T[]=[];for(const item of values)xs.push(item.into());return xs},
 chain<T>(head:T[],tail:Iterable<T>){return head.concat(Array.from(tail))}
}
export function debug_assert_matches(kind:{tag:string},tags:string[],message="assertion failed"){
 if(debug_assertions&&!tags.includes(kind.tag))throw new Error(message)
}
export function panic(msg:string,q:string|{tag:string,def_id:Debug}):never{
 throw new Error(typeof q==="string"?msg.split("{}").join(q):msg.split("{kind:?}").join(q.tag+" { def_id: "+q.def_id.debug()+" }"))
}
`);
  ctx.provide(s,"inputs",`import {type Interner,type Const as Constant,ty as types} from "${api}"
import {AliasTy as AT} from "${ty}"
import {AliasConst as AC} from "${ct}"
import {Const as CT} from "${factory}"
export * from "${api}"
export type Const<I extends Interner>=Constant<I>
export const Const=CT
export namespace ty{
 export type AliasTyKind<I extends Interner>=types.AliasTyKind<I>
 export type AliasConstKind<I extends Interner>=types.AliasConstKind<I>
 export type AliasTy<I extends Interner>=types.AliasTy<I>
 export type AliasConst<I extends Interner>=types.AliasConst<I>
 export type IsRigid=types.IsRigid
 export const IsRigid=types.IsRigid
 export type TraitRef<I extends Interner>=types.TraitRef<I>
 export const AliasTerm=types.AliasTerm, AliasTy=AT, AliasConst=AC
 export const Projection=types.Projection,Inherent=types.Inherent,Opaque=types.Opaque,Free=types.Free
 export const AliasTyKind=types.AliasTyKind, AliasConstKind=types.AliasConstKind
}
`);
  return {inputs:ctx.relative(s,"inputs"),api};
}
