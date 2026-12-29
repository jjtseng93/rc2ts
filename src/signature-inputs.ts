import {definition} from "./expansion-bridge";
import {inside,read} from "./choice-head";
import {signature} from "./lint-handler";
import {variants} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {queryEnvironment} from "./temp-projections";
import {need} from "./traversal-model";
import {patterns} from "./type-patterns";
import {markedValues} from "./type-visitation";
import type {Directives} from "./use";

export function signatureInputs(ctx:RecordIndex,d:Directives,api:string,symbol:string){
  const s=ctx.scope;
  const paths=new Set(["rustc_abi::ExternAbi","rustc_session::PointerAuthSchema","rustc_span::sym",
    "crate::ptrauth::llvm_siphash::llvm_pointer_auth_stable_siphash","rustc_middle::ty",
    ...["Instance","Ty","TyCtxt","Unnormalized"].map(k=>"rustc_middle::ty::"+k)]);
  for(const u of d.uses)need(!u.vis&&!u.glob&&!u.extern&&u.path.at(-1)===u.local&&paths.delete(u.path.join("::")),"signature import "+u.local);
  need(!paths.size&&!d.modules.length&&["Some","None","Option","Ok","Vec","String","Sized","matches"].every(k=>s.prelude(k))&&
    ["u8","u16","u64","bool","str"].every(k=>s.primitive(k)),"type encoding prelude");
  const hash=definition(s,"llvm_pointer_auth_stable_siphash","fn","rustc_middle::ptrauth::llvm_siphash");
  signature(hash,"pub fn llvm_pointer_auth_stable_siphash(data:&[u8])->u16");
  need(ctx.load(hash)?.includes("export function llvm_pointer_auth_stable_siphash(data: Bytes): u16"),"byte encoding consumer");
  const ty=definition(s,"Ty","struct","rustc_middle::ty");
  const inst=definition(s,"Instance","struct",ty.id+"::instance");
  const context=definition(s,"TyCtxt","struct",ty.id+"::context");
  const sty=definition(s,"Unnormalized","type",ty.id+"::sty");
  definition(s,"ty::TyKind","type",sty.id);
  definition(s,"ty::TypingEnv","struct",ty.id);
  definition(s,"ty::PseudoCanonicalInput","struct",ty.id);
  const t=definition(sty,"ir::TyKind","enum","rustc_type_ir::ty_kind");
  const tags=[...patterns(t).keys()];
  const marker=definition(sty,"ir::Unnormalized","struct","rustc_type_ir::unnormalized");
  const alias=ctx.provide(marker,"constructors",markedValues(marker,"new").ts),env=queryEnvironment(ctx,ty);
  signature(marker,"pub fn skip_binder(self)->T{self.value.skip_binder()}");
  const binder=t.parent?.()?.child("binder");
  signature(binder,"pub fn instantiate<A>(self,cx:I,args:A)->Unnormalized<I,T>");
  signature(binder,"pub fn skip_binder(self)->T");
  signature(inst,"pub struct Instance<'tcx>{pub def:InstanceKind<'tcx>,pub args:GenericArgs<'tcx>,}");
  signature(inst,"pub fn def_id(self)->DefId");
  signature(sty,"pub type Unnormalized<'tcx,T>=ir::Unnormalized<TyCtxt<'tcx>,T>;");
  signature(sty,"pub type TyKind<'tcx>=ir::TyKind<TyCtxt<'tcx>>;");
  signature(sty,"pub fn kind(self)->TyKind<'tcx>");
  signature(sty,"pub fn is_unit(self)->bool");
  signature(context,"pub fn is_diagnostic_item(self,name:Symbol,did:DefId)->bool");
  signature(ty,"pub fn item_name(self,id:impl IntoQueryKey<DefId>)->Symbol");
  const normalize=ty.child("normalize_erasing_regions");
  signature(normalize,"pub fn normalize_erasing_regions<T>(self,typing_env:ty::TypingEnv<'tcx>,value:Unnormalized<'tcx,T>,)->T");
  signature(normalize,"pub fn instantiate_and_normalize_erasing_regions<T>(self,param_args:GenericArgs<'tcx>,typing_env:ty::TypingEnv<'tcx>,value:EarlyBinder<'tcx,T>,)->T");
  signature(ty.child("generic_args"),"pub fn type_at(&self,i:usize)->Ty<'tcx>");
  signature(ty.child("adt"),"pub fn did(self)->DefId");
  signature(ty.child("adt"),"pub fn is_enum(self)->bool");
  signature(ty.child("adt"),"pub fn repr(self)->ReprOptions");
  signature(t,"pub fn inputs(self)->I::FnInputTys");
  signature(t,"pub fn output(self)->I::Ty");
  signature(t,"pub fn abi(self)->ExternAbi");
  signature(t,"pub fn c_variadic(self)->bool");
  signature(definition(t,"FloatTy","enum","rustc_ast_ir"),"pub fn bit_width(self)->u64");
  const queries=ty.parent?.()?.child("queries");
  signature(queries,"query layout_of(key:ty::PseudoCanonicalInput<'tcx,Ty<'tcx>>)->Result<ty::layout::TyAndLayout<'tcx>,&'tcx ty::layout::LayoutError<'tcx>>");
  signature(queries,"query fn_sig(key:DefId)->ty::EarlyBinder<'tcx,ty::PolyFnSig<'tcx>>");
  const session=definition(s,"PointerAuthSchema","struct","rustc_session::session");
  signature(session,"pub struct PointerAuthSchema{pub is_address_discriminated:PointerAuthAddressDiscriminator,pub discrimination_kind:PointerAuthDiscrimination,pub key:PointerAuthARM8_3Key,pub constant_discriminator:u16,}");
  signature(session,"pub enum PointerAuthAddressDiscriminator{HardwareAddress(bool),Synthetic(u64),}");
  signature(session,"pub enum PointerAuthDiscrimination{None,Type,Decl,Constant,}");
  signature(session,"pub enum PointerAuthARM8_3Key{ASIA=0,ASIB=1,ASDA=2,ASDB=3,}");
  const sym=s.find(["sym",symbol])?.symbolValue;
  need(sym!==undefined&&s.find(["sym"])?.owner.id==="rustc_span::symbol","encoding diagnostic item");
  const abi=definition(s,"ExternAbi","enum","rustc_abi::extern_abi");
  signature(abi.parent?.(),"pub const fn bytes(self)->u64");
  signature(abi.parent?.(),"pub fn simd(&self)->bool");
  const entry=abi.source().items.get("ExternAbi")!;
  const cases=variants(inside(read(entry.row.slice(entry.start),"enum ExternAbi @@body").body));
  const simple:string[]=[],unwind:string[]=[];
  for(const [name,v] of cases){
    need(!v.tuple,"unsupported ABI");
    if(v.fields){
      need(v.fields.size===1&&v.fields.get("unwind")?.type.join("")==="bool","ABI fields");
      unwind.push(name);
    }else simple.push(name);
  }
  need(unwind.includes("C")&&unwind.includes("System")&&simple.length,"C and System ABI");
  ctx.provide(s,"inputs",`import { Bytes } from "@rc2ts/host"
export {type Option,Some,None} from "@rc2ts/compat"
import type {Result} from "@rc2ts/compat"
import {Unnormalized} from "${alias}"
import {TypingEnv,type PseudoCanonicalInput} from "${env}"
export {Unnormalized}
export type u8=number
export type u16=bigint
export type u64=bigint
export function b(x:string):u8{return x.charCodeAt(0)}
export class Vec<T extends u8>{
    private readonly data:T[]=[]
    static new<T extends u8>(){return new Vec<T>()}
    push(x:T){this.data.push(x)}
    extend_from_slice(x:string){for(let i=0;i<x.length;i++)this.push(x.charCodeAt(i) as T)}
    bytes(){return Bytes.array(this.data)}
}
export function as_bytes(s:string){return Buffer.prototype.toString.call(Buffer.from(s),"latin1")}
export const sym={${symbol}:${JSON.stringify(sym)}}
export interface PointerAuthSchema{
    is_address_discriminated:boolean|bigint
    discrimination_kind:"None"|"Type"|"Decl"|"Constant"
    key:0|1|2|3
    constant_discriminator:u16
}
export type ExternAbi={tag:${unwind.map(n=>JSON.stringify(n)).join("|")},unwind:boolean}
    | {tag:${simple.map(n=>JSON.stringify(n)).join("|")}}
export const ExternAbi={C:"C",System:"System"} as const
export function matches(v:ExternAbi,a:ExternAbi["tag"],b:ExternAbi["tag"]){return v.tag===a||v.tag===b}
${api}
type DefId=bigint
export interface Ty{kind():ty.Kind;is_unit():boolean}
export interface Instance{args:ty.GenericArgs;def_id():DefId}
export interface TyCtxt{
    normalize_erasing_regions(env:TypingEnv<unknown>,value:Unnormalized<unknown,Ty>):Ty
    instantiate_and_normalize_erasing_regions(args:ty.GenericArgs,env:TypingEnv<unknown>,sig:ty.Early):ty.Binder<ty.FnSig>
    fn_sig(id:DefId):ty.Early
    layout_of(input:PseudoCanonicalInput<unknown,Ty>):Result<{size:{bytes():u64}},object>
    dcx():{delayed_bug(s:string):void}
    item_name(id:DefId):{to_string():string}
    is_diagnostic_item(sym:string,id:DefId):boolean
    lang_items():{option_type():DefId|null}
}
const Environment=TypingEnv
export enum Tag {
    ${tags.join(",")}
}
export namespace ty{
    export const TypingEnv=Environment
    export const ${tags.map(n=>n+"=Tag."+n).join(",")}
    export interface FloatTy{bit_width():number}
    export interface FnSigTys{inputs():readonly Ty[];output():Ty}
    export interface FnHeader{abi():ExternAbi;c_variadic():boolean}
    export interface FnSig extends FnSigTys,FnHeader{}
    export interface GenericArgs{type_at(i:number):Ty}
    export interface Binder<T>{skip_binder():T}
    export interface Early{instantiate(tcx:TyCtxt,args:GenericArgs):Binder<FnSig>}
    export interface AdtDef{did():DefId;is_enum():boolean;repr():{simd():boolean}}
    export type Kind=
        | {tag:Tag.Adt;def:AdtDef;args:GenericArgs}
        | {tag:Tag.FnPtr;sig:Binder<FnSigTys>;header:FnHeader}
        | {tag:Tag.FnDef;def_id:DefId;bound:Binder<GenericArgs>}
        | {tag:Tag.Array;elem:Ty}
        | {tag:Tag.Float;f:FloatTy}
        | {tag:Exclude<Tag,Tag.Adt|Tag.FnPtr|Tag.FnDef|Tag.Array|Tag.Float>}
}

// Fixed slots separate FnDef binders and ADT arguments. Opaque inputs
// retain their original data on the caller-owned Ty.
export class Kind {
    private constructor(readonly tag:Tag, readonly sig?:ty.Binder<ty.FnSigTys>, readonly header?:ty.FnHeader, readonly def?:ty.AdtDef, readonly def_id?:bigint, readonly args?:ty.GenericArgs,readonly bound?:ty.Binder<ty.GenericArgs>, readonly f?:ty.FloatTy, readonly elem?:Ty){}
    static fnptr(sig:ty.Binder<ty.FnSigTys>,h:ty.FnHeader){return new Kind(Tag.FnPtr,sig,h) as ty.Kind}
    static fndef(id:bigint,args:ty.Binder<ty.GenericArgs>){return new Kind(Tag.FnDef,undefined,undefined,undefined,id,undefined,args) as ty.Kind}
    static adt(d:ty.AdtDef,args:ty.GenericArgs){return new Kind(Tag.Adt,undefined,undefined,d,undefined,args) as ty.Kind}
    static array(e:Ty){return new Kind(Tag.Array,undefined,undefined,undefined,undefined,undefined,undefined,undefined,e) as ty.Kind}
    static float(f:ty.FloatTy){return new Kind(Tag.Float,undefined,undefined,undefined,undefined,undefined,undefined,f) as ty.Kind}
    static plain(t:Exclude<Tag,Tag.Array|Tag.Float|Tag.FnPtr|Tag.FnDef|Tag.Adt>){return new Kind(t) as ty.Kind}
}`);
  return ctx.link(hash);
}
