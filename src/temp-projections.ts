// Project the actual inherent constructors, including their checked
// integer conversions. Include every import when scoring each module.
import {definition} from "./expansion-bridge";
import {signature} from "./lint-handler";
import {find,same} from "./query-contract";
import {members} from "./receiver-types";
import {attributes,type RecordIndex,type RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";

export function project(ctx:RecordIndex,s:RecordScope,key:string,items:(string|[string,...string[]])[],ts:string){
  const rs=items.map(item=>{
    if(typeof item==="string"){signature(s,item);return item;}
    const [head,...methods]=item;
    for(const method of methods){
      const matches=s.source().implementations.filter(({row,start})=>{
        const open=row.indexOf("{",start);
        if(!shape(row.slice(start,open),head))return false;
        return [...members(row,open)].some(m=>shape(m.row.slice(attributes(m.row).end),method));
      });
      need(matches.length===1,"unverified "+head+" "+method);
    }
    return head+"{"+methods.join("\n")+"}";
  }).join("\n");
  checkSimilarity(s.id+"::"+key,rs,ts);
  return ctx.provide(s,key,ts);
}

export function unsignedScalar(ctx:RecordIndex,co:RecordScope){
  const int=definition(co,"ScalarInt","struct","rustc_middle::ty::consts::int");
  const scalar=definition(co,"Scalar","enum","rustc_middle::mir::interpret::value");
  definition(co,"bug","macro","rustc_span::macros");
  definition(scalar,"Size","struct","rustc_abi");
  same(scalar,"bug",find(co,"bug"));
  same(scalar,"ScalarInt",find(co,"ScalarInt"));
  same(int,"Size",find(scalar,"Size"));
  signature(scalar,"Int(ScalarInt),");
  signature(co,"Scalar(Scalar),");
  signature(co,"Val(ConstValue,Ty<'tcx>),");
  const intPath=project(ctx,int,"unsigned",[
    `pub struct ScalarInt { data: u128, size: NonZero<u8>, }`,
    ["impl ScalarInt",
      `fn raw(data: u128, size: Size) -> Self { Self { data, size: NonZero::new(size.bytes() as u8).unwrap() } }`,
      `pub fn try_from_uint(i: impl Into<u128>, size: Size) -> Option<Self> { let (r, overflow) = Self::truncate_from_uint(i, size); if overflow { None } else { Some(r) } }`,
      `pub fn truncate_from_uint(i: impl Into<u128>, size: Size) -> (Self, bool) { let data = i.into(); let r = Self::raw(size.truncate(data), size); (r, r.data != data) }`,
    ],
  ],`import {Into,u8,u128,Size,NonZero,None,Some} from "./int.u";
export interface ScalarInt {
  data:u128,
  size:NonZero<u8>,
}
export class ScalarInt {
  static raw(data:u128,size:Size) {
    return {data,size:NonZero.new(size.bytes()).unwrap()}
  }
  static try_from_uint(i:Into<u128>,size:Size) {
    let {r,overflow}=ScalarInt.truncate_from_uint(i,size);
    if(overflow){return None}else{return Some(r)}
  }
  static truncate_from_uint(i:Into<u128>,size:Size) {
    let data=Into(i);
    let r=ScalarInt.raw(size.truncate(data),size);
    return {r,overflow:r.data!==data}
  }
}
`);
  const scalarPath=project(ctx,scalar,"uint",[
    ["impl<Prov> From<ScalarInt> for Scalar<Prov>",
      `fn from(ptr: ScalarInt) -> Self { Scalar::Int(ptr) }`,
    ],
    ["impl<Prov> Scalar<Prov>",
      `pub fn from_uint(i: impl Into<u128>, size: Size) -> Self { let i = i.into(); ScalarInt::try_from_uint(i, size) .unwrap_or_else(|| bug!("Unsigned value {:#x} does not fit in {} bits", i, size.bits())) .into() }`,
    ],
  ],`import {Into,ScalarInt,Size,bug,u128} from "./value.u";
export class Scalar<Prov> {
    static from(ptr:ScalarInt){
        return Scalar.Int(ptr)
    }
    static Int(x:ScalarInt){return x}
    static from_uint(i_:Into<u128>,size:Size) {
        let i=i_.into();return this.from(ScalarInt.try_from_uint(i,size)
           .unwrap_or_else(()=>bug("Unsigned value {:#x} does not fit in {} bits",i,size.bits())))
    }
}
`);
  // JS interop. Keep the nonzero byte width, and retain the original
  // scalar alongside the existing MIR backend's text representation.
  const size=ctx.provide(int,"u",`import {NonZero as Raw} from "@rc2ts/compat";
export type u8=number;
export type u128=bigint;
export type Into<T>=T;
export const Into=(value:bigint)=>BigInt(value);
export interface Size { bytes():number; bits():number; truncate(value:bigint):bigint }
export type NonZero<T extends number>=Raw<T>;
class Wrapped<T>{
  constructor(private value:T|null){}
  unwrap_or_else(f:()=>never){return this.value===null?f():this.value;}
}
class Width {
  constructor(private value:Raw<number>|null){}
  unwrap(){if(this.value===null)throw RangeError("zero width");return this.value;}
}
export const NonZero={new(value:number){return new Width(Raw.new(value&255));}};
export const Some=<T>(x:T)=>new Wrapped(x);
export const None=new Wrapped<never>(null);
`);
  ctx.provide(scalar,"u",`export {ScalarInt} from "${intPath}";
export type {Size,u128} from "${size}";
export type Into<T>={into():T};
export function bug(format:string,i:bigint,n:number):never{
  throw Error(format.replace("{:#x}","0x"+i.toString(16)).replace("{}",String(n)));
}
`);
  return {scalarPath,size};
}

export function temporaryTypes(ctx:RecordIndex,mir:RecordScope){
  const co=definition(ctx.scope,"Const","enum","rustc_middle::mir::consts");
  const ty=definition(co,"ty::TypingEnv","struct","rustc_middle::ty");
  definition(co,"ty::ParamEnv","struct",ty.id);
  same(co,"Ty",find(ctx.scope,"Ty"));
  const {scalarPath,size}=unsignedScalar(ctx,co);
  const tyPath=queryEnvironment(ctx,ty);
  const coPath=project(ctx,co,"bits",[
    ["impl<'tcx> Const<'tcx>",
      `pub fn from_bits( tcx: TyCtxt<'tcx>, bits: u128, typing_env: ty::TypingEnv<'tcx>, ty: Ty<'tcx>, ) -> Self { let size = tcx .layout_of(typing_env.as_query_input(ty)) .unwrap_or_else(|e| bug!("could not compute layout for {ty:?}: {e:?}")) .size; let cv = ConstValue::Scalar(Scalar::from_uint(bits, size)); Self::Val(cv, ty) }`,
      `pub fn from_usize(tcx: TyCtxt<'tcx>, n: u64) -> Self { let ty = tcx.types.usize; let typing_env = ty::TypingEnv::fully_monomorphized(); Self::from_bits(tcx, n as u128, typing_env, ty) }`,
    ],
  ],`import {TyCtxt,Ty,u64,u128,ty,bug,ConstValue,Scalar,Val,Into} from "./consts.api";
export class Const<tcx>{
    static from_bits<tcx>(tcx:TyCtxt<tcx>,bits:u128,typing_env:ty.TypingEnv<tcx>,ty_:Ty<tcx>){
        let size=tcx.layout_of(ty.TypingEnv.as_query_input(typing_env,ty_))
           .unwrap_or_else(e=>bug("could not compute layout for {ty:?}: {e:?}",ty_,e)).size;
        let cv=ConstValue.Scalar(Scalar.from_uint(Into(bits),size));
        return Val(cv,ty_)
    }
    static from_usize<tcx>(tcx:TyCtxt<tcx>,n:u64){
        let ty_=tcx.types.usize;
        let typing_env=ty.TypingEnv.fully_monomorphized<tcx>();
        return Const.from_bits(tcx,u128(n),typing_env,ty_)
    }
}
`);
  const {mirPath}=temporaryDeclaration(ctx,mir);
  const cfg=ctx.provide(co,"api",`import * as ty from "${tyPath}";
import {Scalar} from "${scalarPath}";
import type {Size} from "${size}";
export {ty,Scalar};
export type u64=bigint;
export type u128=bigint;
export const u128=(n:bigint)=>BigInt.asUintN(64,n);
export function Into(n:bigint){return {into(){return n;}};}
export type Ty<T>=string;
export interface TyCtxt<T>{
  types:{usize:string};
  layout_of(input:ty.PseudoCanonicalInput<T,Ty<T>>):{
    unwrap_or_else(f:(error:string)=>never):{size:Size}
  }
}
export function bug(format:string,ty:string,error:string):never{
  throw Error(format.replace("{ty:?}",ty).replace("{e:?}",error));
}
type Int=ReturnType<typeof Scalar.Int>;
class CV{readonly tag="Scalar";constructor(readonly data:Int){}}
export const ConstValue={Scalar(data:Int){return new CV(data);}};
export function Val(cv:ReturnType<typeof ConstValue.Scalar>,ty:string){
  const bits=cv.data.data;
  return {ty,value:ty==="bool"?String(bits!==0n):String(bits),cv};
}
`);
  return {mirPath,coPath,tyPath,cfg};
}

export function temporaryDeclaration(ctx:RecordIndex,mir:RecordScope){
  const mut=definition(mir,"Mutability","enum","rustc_ast_ir");
  signature(mut,"pub enum Mutability{Not,Mut,}");
  signature(mir,"pub enum ClearCrossCrate<T>{Clear,Set(T),}");
  signature(mir,"FakeBorrow,Boring,}");
  signature(mir,"pub fn outermost(span:Span)->Self{SourceInfo{span,scope:OUTERMOST_SOURCE_SCOPE}}");
  const mirPath=project(ctx,mir,"temporary",[
    `pub struct LocalDecl<'tcx> { pub mutability: Mutability, pub local_info: ClearCrossCrate<Box<LocalInfo<'tcx>>>, pub ty: Ty<'tcx>, pub user_ty: Option<Box<UserTypeProjections>>, pub source_info: SourceInfo, }`,
    ["impl<'tcx> LocalDecl<'tcx>",
      `pub fn new(ty: Ty<'tcx>, span: Span) -> Self { Self::with_source_info(ty, SourceInfo::outermost(span)) }`,
      `pub fn with_source_info(ty: Ty<'tcx>, source_info: SourceInfo) -> Self { LocalDecl { mutability: Mutability::Mut, local_info: ClearCrossCrate::Set(Box::new(LocalInfo::Boring)), ty, user_ty: None, source_info, } }`,
    ],
  ],`import {Mutability,ClearCrossCrate,Box,LocalInfo,Ty,Option,Span,UserTypeProjections,None} from "./mod.temp";
import {SourceInfo} from "@rc2ts/mir";
export interface LocalDecl<tcx> {
  mutability: Mutability,
  local_info: ClearCrossCrate<Box<LocalInfo<tcx>>>,
  ty: Ty<tcx>,
  user_ty: Option<Box<UserTypeProjections>>,
  source_info: SourceInfo,
}
export class LocalDecl<tcx> {
    static new<tcx>(ty:Ty<tcx>,span:Span) {
        return LocalDecl.with_source_info<tcx>(ty,SourceInfo.outermost(span))
    }
    static with_source_info<tcx>(ty:Ty<tcx>,source_info:SourceInfo):LocalDecl<tcx> {
        return {
            mutability:Mutability.Mut,
            local_info:ClearCrossCrate.Set(Box.new(LocalInfo.Boring)),
            ty,
            user_ty:None,
            source_info,
        }
    }
}
`);
  const temp=ctx.provide(mir,"temp",`export {Box,None,type Option} from "@rc2ts/compat";
import type {SourceInfo} from "@rc2ts/mir";
export type Span=SourceInfo["span"];
export type Ty<T>=string;
export type Mutability="Not"|"Mut";
export const Mutability={Mut:"Mut" as const};
export type ClearCrossCrate<T>={tag:"Clear"}|{tag:"Set",data:T};
class SetValue<T>{readonly tag="Set";constructor(readonly data:T){}}
export const ClearCrossCrate={Set<T>(data:T){return new SetValue(data);}};
export type LocalInfo<T>={tag:"Boring"|"FakeBorrow"};
export const LocalInfo={Boring:{tag:"Boring" as const},FakeBorrow:{tag:"FakeBorrow" as const}};
declare const opaque:unique symbol;
export type UserTypeProjections={readonly [opaque]:"UserTypeProjections"};
`);
  return {mirPath,temp};
}

export function queryEnvironment(ctx:RecordIndex,ty:RecordScope){
  const tyPath=project(ctx,ty,"queryEnv",[
    `pub struct ParamEnv<'tcx> { caller_bounds: Clauses<'tcx>, }`,
    ["impl<'tcx> ParamEnv<'tcx>",
      `pub fn empty() -> Self { Self { caller_bounds: ListWithCachedTypeInfo::empty() } }`,
    ],
    `pub struct TypingEnv<'tcx> { #[type_foldable(identity)] #[type_visitable(ignore)] typing_mode: TypingModeEqWrapper<'tcx>, pub param_env: ParamEnv<'tcx>, }`,
    ["impl<'tcx> TypingEnv<'tcx>",
      `pub fn new(param_env: ParamEnv<'tcx>, typing_mode: TypingMode<'tcx>) -> Self { Self { typing_mode: TypingModeEqWrapper(typing_mode), param_env } }`,
      `pub fn fully_monomorphized() -> TypingEnv<'tcx> { Self::new(ParamEnv::empty(), TypingMode::Codegen) }`,
      `pub fn post_analysis_no_rigid_aliases(tcx:TyCtxt<'tcx>,def_id:impl IntoQueryKey<DefId>,)->TypingEnv<'tcx>{
        TypingEnv::new(tcx.param_env_normalized_for_post_analysis(def_id),TypingMode::PostAnalysis)
      }`,
      `pub fn codegen(tcx:TyCtxt<'tcx>,def_id:impl IntoQueryKey<DefId>)->TypingEnv<'tcx>{
        TypingEnv::new(tcx.param_env_normalized_for_post_analysis(def_id),TypingMode::Codegen)
      }`,
      `pub fn as_query_input<T>(self, value: T) -> PseudoCanonicalInput<'tcx, T> where T: TypeVisitable<TyCtxt<'tcx>>, { PseudoCanonicalInput { typing_env: self, value } }`,
    ],
    `pub struct PseudoCanonicalInput<'tcx, T> { pub typing_env: TypingEnv<'tcx>, pub value: T, }`,
  ],`import {Self,Clauses,ListWithCachedTypeInfo,TypingMode,TypingModeEqWrapper,TyCtxt} from "./mod.ty";
export interface ParamEnv<tcx>{caller_bounds:Clauses<tcx>,}
export class ParamEnv<tcx>{
    static empty<tcx>(){ return Self(this<tcx>,{caller_bounds:ListWithCachedTypeInfo.empty()}) }
}
export interface TypingEnv<tcx>{typing_mode:TypingModeEqWrapper<tcx>,param_env:ParamEnv<tcx>}
export class TypingEnv<tcx>{
    static new<tcx>(param_env:ParamEnv<tcx>,typing_mode:TypingMode<tcx>){
        return Object.assign(new TypingEnv<tcx>(),{typing_mode:TypingModeEqWrapper(typing_mode),param_env})
    }
    static fully_monomorphized<tcx>():TypingEnv<tcx>{
        return TypingEnv.new(ParamEnv.empty(),TypingMode.Codegen)
    }
    static post_analysis_no_rigid_aliases<tcx,K>(tcx:TyCtxt<tcx,K>,def_id:K):TypingEnv<tcx>{
        return TypingEnv.new(tcx.param_env_normalized_for_post_analysis(def_id),TypingMode.PostAnalysis)
    }
    static codegen<tcx,K>(tcx:TyCtxt<tcx,K>,def_id:K):TypingEnv<tcx>{
        return TypingEnv.new(tcx.param_env_normalized_for_post_analysis(def_id),TypingMode.Codegen)
    }
    static as_query_input<tcx,T>(self:TypingEnv<tcx>,value:T):PseudoCanonicalInput<tcx,T>{
        return self.as_query_input(value)
    }
    as_query_input<T>(value:T){
        return {typing_env:this,value}
    }
}
export interface PseudoCanonicalInput<tcx,T>{
 typing_env:TypingEnv<tcx>,
 value:T,
}
`);
  ctx.provide(ty,"ty",`export type Clauses<T>=readonly T[];
export interface TyCtxt<T,K>{param_env_normalized_for_post_analysis(id:K):{caller_bounds:Clauses<T>}}
export const ListWithCachedTypeInfo={empty():readonly never[]{return [];}};
export const TypingMode={Codegen:"Codegen" as const,PostAnalysis:"PostAnalysis" as const};
export type TypingMode<T>=T|typeof TypingMode.Codegen|typeof TypingMode.PostAnalysis;
export type TypingModeEqWrapper<T>=readonly [TypingMode<T>];
export function TypingModeEqWrapper<T>(mode:TypingMode<T>):TypingModeEqWrapper<T>{return [mode];}
export function Self<T extends object>(type:new()=>T,fields:T):T{return Object.assign(new type(),fields);}
`);
  return tyPath;
}
