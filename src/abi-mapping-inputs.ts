import {definition} from "./expansion-bridge";
import {signature,variantTags} from "./lint-handler";
import type {RecordIndex} from "./record-index";
import {project,queryEnvironment} from "./temp-projections";
import {need} from "./traversal-model";
import {patterns} from "./type-patterns";
import type {Directives} from "./use";

export function abiMappingInputs(ctx:RecordIndex,d:Directives,symbol:string){
  const paths=new Set(["bitflags::bitflags","rustc_abi::BackendRepr","rustc_abi::TyAbiInterface","rustc_span::sym",
    "rustc_target::callconv::ArgAbi","crate::ty",...["Ty","TyCtxt","TypingEnv","PseudoCanonicalInput"].map(n=>"crate::ty::"+n)]);
  const s=ctx.scope;
  for(const u of d.uses)need(!u.vis&&!u.glob&&!u.extern&&u.path.at(-1)===u.local&&paths.delete(u.path.join("::")),"ABI mapping import "+u.local);
  need(!paths.size&&!d.modules.length&&["Some","None","Option","Vec"].every(n=>s.prelude(n))&&s.primitive("u64"),"mapping prelude");
  const type=definition(s,"Ty","struct","rustc_middle::ty");
  const context=definition(s,"TyCtxt","struct",type.id+"::context");
  const sty=definition(s,"ty::TyKind","type",type.id+"::sty");
  const t=definition(sty,"ir::TyKind","enum","rustc_type_ir::ty_kind");
  const kinds=patterns(t);
  definition(s,"TypingEnv","struct",type.id);
  definition(s,"PseudoCanonicalInput","struct",type.id);
  const env=queryEnvironment(ctx,type);
  signature(sty,"pub type TyKind<'tcx>=ir::TyKind<TyCtxt<'tcx>>;");
  signature(sty,"pub fn kind(self)->TyKind<'tcx>");
  signature(context,"fn intern_raw_ptr(&self,pointee:Ty<'tcx>,mutability:hir::Mutability,)->Ty<'tcx>");
  signature(context,"fn intern_slice(&self,element:Ty<'tcx>)->Ty<'tcx>");
  signature(context,"pub fn get_diagnostic_item(self,name:Symbol)->Option<DefId>");
  signature(type.child("adt"),"pub fn did(self)->DefId");
  signature(type.child("generic_args"),"pub fn type_at(&self,i:usize)->Ty<'tcx>");
  signature(type.parent?.()?.child("queries"),"query layout_of(key:ty::PseudoCanonicalInput<'tcx,Ty<'tcx>>)->Result<ty::layout::TyAndLayout<'tcx>,&'tcx ty::layout::LayoutError<'tcx>>");
  const abi=definition(s,"BackendRepr","enum","rustc_abi");
  signature(abi,"ScalarPair{a:Scalar,b:Scalar,b_offset:Size,},");
  signature(abi,"pub fn index_by_increasing_offset(&self)->impl ExactSizeIterator<Item=usize>");
  signature(abi,"pub const fn bytes(self)->u64");
  const iface=definition(s,"TyAbiInterface","trait",abi.id+"::layout::ty");
  signature(iface,"pub fn field<C>(self,cx:&C,i:usize)->Self where Ty:TyAbiInterface<'a,C>,");
  const arg=definition(s,"ArgAbi","struct","rustc_target::callconv");
  signature(arg,"pub struct ArgAbi<'a,Ty>{pub layout:TyAndLayout<'a,Ty>,pub mode:PassMode,}");
  const m=definition(s,"rustc_ast::Mutability","enum","rustc_ast_ir");
  for(const path of ["hir::Mutability","ty::Mutability"])definition(sty,path,"enum",m.id);
  signature(m,"pub enum Mutability{Not,Mut,}");
  const sym=s.find(["sym",symbol])?.symbolValue;
  need(sym!==undefined&&s.find(["sym"])?.owner.id==="rustc_span::symbol","mapping diagnostic item");
  const span=definition(s,"rustc_span::DUMMY_SP","const","rustc_span::span_encoding");
  signature(span,"pub struct Span(u64);");
  signature(span,"pub const DUMMY_SP:Span=InlineCtxt::try_new_span(0,0,0).unwrap();");
  const spec=project(ctx,sty,"pointers",[["impl<'tcx> Ty<'tcx>",
    "pub fn new_ptr(tcx:TyCtxt<'tcx>,ty:Ty<'tcx>,mutbl:ty::Mutability)->Ty<'tcx>{tcx.interners.intern_raw_ptr(ty,mutbl)}",
    "pub fn new_mut_ptr(tcx:TyCtxt<'tcx>,ty:Ty<'tcx>)->Ty<'tcx>{Ty::new_ptr(tcx,ty,hir::Mutability::Mut)}",
    "pub fn new_slice(tcx:TyCtxt<'tcx>,ty:Ty<'tcx>)->Ty<'tcx>{tcx.interners.intern_slice(ty)}",
  ]],`import {TyCtxt,ty,hir} from "./sty.ptrInputs"
export interface Ty<$tcx> extends ty.Input<$tcx>{}
export abstract class Ty<$tcx>{
    static new_ptr<$tcx>(tcx:TyCtxt<$tcx>,ty:Ty<$tcx>,mutbl:ty.Mutability):Ty<$tcx>{
        return tcx.interners.intern_raw_ptr(ty,mutbl)
    }
    static new_mut_ptr<$tcx>(tcx:TyCtxt<$tcx>,ty:Ty<$tcx>):Ty<$tcx>{
        return Ty.new_ptr(tcx,ty,hir.Mutability.Mut)
    }
    static new_slice<$tcx>(tcx:TyCtxt<$tcx>,ty:Ty<$tcx>):Ty<$tcx>{
        return tcx.interners.intern_slice(ty)
    }
}
`);
  const api=ctx.provide(sty,"ptrInputs",`import type {Ty} from "./sty.pointers"
import type {PseudoCanonicalInput} from "${env}"
export {TypingEnv,type PseudoCanonicalInput} from "${env}"
${variantTags(m,"Mutability","Mut")}
${variantTags(t,"TyKind","Tag")}
export namespace hir{export const Mutability=Mut}
type DefId=bigint
export namespace ty{
    export const {${[...kinds.keys()].join(",")}}=Tag
    export type Mutability=Mut
    export type Kind<I>=
        | {tag:Tag.Adt;def:{did():DefId};args:{type_at(i:number):Ty<I>}}
        | {tag:Tag.Slice;elem_ty:Ty<I>}
        | {tag:Tag.Ref|Tag.RawPtr;inner:Ty<I>;mutbl:Mut}
        | {tag:Exclude<Tag,Tag.Adt|Tag.Slice|Tag.Ref|Tag.RawPtr>}
    export interface Input<I>{kind():Kind<I>;debug():string}
}
export interface TyCtxt<I>{
    readonly types:{readonly usize:Ty<I>}
    readonly interners:{
        intern_raw_ptr(t:Ty<I>,m:Mut):Ty<I>
        intern_slice(t:Ty<I>):Ty<I>
    }
    layout_of(q:PseudoCanonicalInput<I,Ty<I>>):{unwrap():{size:{bytes():bigint}}}
    dcx():{span_err(span:bigint,message:string):unknown}
    get_diagnostic_item(name:string):DefId|null
}
`);
  ctx.provide(s,"inputs",`import {ty,Mut as M} from "${api}"
import {TypingEnv} from "${api}"
export {ty,TypingEnv,type TyCtxt} from "${api}"
export {Ty} from "${spec}"
export {type Option,Some,None,unreachable,unimplemented} from "@rc2ts/compat"
export type Vec<T>=T[]
export type u64=bigint
export const u64=BigInt
// Copy the by-value environment into its nominal carrier. Its shared
// ParamEnv holds interned immutable clause data, not owned vectors.
export class PseudoCanonicalInput<I,T>{
    readonly typing_env:TypingEnv<I>
    constructor(env:TypingEnv<I>,readonly value:T){this.typing_env=Object.assign(new TypingEnv<I>(),env)}
}
export class Static<T>{constructor(readonly Static:T){}}
export class Slice<T>{constructor(readonly Slice:T){}}
export type bitflags=u64
export const DUMMY_SP=0n
export const sym={${symbol}:${JSON.stringify(sym)}}
export const {Not,Mut}=M
${variantTags(abi,"BackendRepr")}
export interface TyAbiInterface<T,C>{
    field(cx:C,i:number):{ty:T;size:{bytes():u64}}
}
export interface ArgAbi<I,T extends ty.Input<I>,C>{
    layout:TyAbiInterface<T,C>&{
        fields:{index_by_increasing_offset():Iterable<number>}
        backend_repr:{tag:BackendRepr}
    }
}
export function pair<A,B>(a:A,b:B):[A,B]{return [a,b]}
export function range(start:number,end:number){
    const ns:number[]=[]
    for(let i=start;i<end;i++)ns.push(i)
    return ns
}
export function format(pattern:string,t:{debug():string}){return pattern.replace("{:?}",()=>t.debug())}
`);
  return kinds;
}
