import type {RecordIndex,RecordScope} from "./record-index";
import type {Directives} from "./use";
import {need} from "./traversal-model";
import {signature} from "./lint-handler";
import {binding} from "./flow-bindings";
import {inputMethod,find} from "./query-contract";

const inherent="impl<'tcx,M:Machine<'tcx>> InterpCx<'tcx,M>";
const placeImpl="impl<'tcx,Prov,M> InterpCx<'tcx,M> where Prov:Provenance,M:Machine<'tcx,Provenance=Prov>,";

function machineContract(owner:RecordScope){
  signature(owner,"fn atomic_load(ecx:&InterpCx<'tcx,Self>,place:&MPlaceTy<'tcx,Self::Provenance>,ordering:AtomicOrdering,) -> InterpResult<'tcx,Scalar<Self::Provenance>>;");
  signature(owner,"fn atomic_store(ecx:&mut InterpCx<'tcx,Self>,place:&MPlaceTy<'tcx,Self::Provenance>,val:&ImmTy<'tcx,Self::Provenance>,ordering:AtomicOrdering,) -> InterpResult<'tcx>;");
  signature(owner,"fn atomic_rmw(ecx:&mut InterpCx<'tcx,Self>,place:&MPlaceTy<'tcx,Self::Provenance>,op:AtomicRmwOp,operand:&ImmTy<'tcx,Self::Provenance>,ordering:AtomicOrdering,) -> InterpResult<'tcx,Scalar<Self::Provenance>>;");
  signature(owner,"fn atomic_compare_exchange(ecx:&mut InterpCx<'tcx,Self>,place:&MPlaceTy<'tcx,Self::Provenance>,expected_old:&ImmTy<'tcx,Self::Provenance>,new:&ImmTy<'tcx,Self::Provenance>,can_fail_spuriously:bool,success_ordering:AtomicOrdering,failure_ordering:AtomicOrdering,) -> InterpResult<'tcx,(Scalar<Self::Provenance>,bool)>;");
  signature(owner,"fn atomic_fence(ecx:&InterpCx<'tcx,Self>,ordering:AtomicOrdering,singlethread:bool,) -> InterpResult<'tcx>;");
}
export function atomicInputs(ctx:RecordIndex,d:Directives,symbols:string[]){
  const s=ctx.scope,cx=binding(s,"InterpCx","struct").owner,place=binding(s,"PlaceTy","struct").owner,operand=binding(s,"OpTy","struct").owner;
  const names=new Set(["rustc_middle::mir::BinOp","rustc_middle::mir","rustc_middle::ty","rustc_span::Symbol","rustc_span::span_bug","rustc_span::sym","tracing::trace",
    ...["AtomicRmwOp","Immediate","InterpCx","InterpResult","Machine","OpTy","PlaceTy","Scalar","interp_ok"].map(n=>"super::"+n)]);
  for(const u of d.uses)need(!u.vis&&!u.glob&&!u.extern&&u.local===u.path.at(-1)&&names.delete(u.path.join("::")),"unexpected Machine import");
  need(!names.size&&!d.modules.length&&binding(s,"Immediate","enum").owner===operand,"missing Machine input");
  machineContract(binding(s,"Machine","trait").owner);
  signature(binding(s,"AtomicRmwOp","enum").owner,"enum AtomicRmwOp{MirOp{op:mir::BinOp,neg:bool,},Max,Min,Swap,}");
  signature(operand,"ScalarPair(Scalar<Prov>,Scalar<Prov>),");
  signature(binding(s,"Scalar","enum").owner,"pub fn from_bool(b:bool)->Self{Scalar::Int(b.into())}");
  const int=find(s,"ty::ScalarInt").owner;
  signature(int,"from_x_for_scalar_int!(u8,u16,u32,u64,u128,bool);");
  signature(int,"Self {data:u128::from(u),size:NonZero::new(size_of::<$ty>() as u8).unwrap(),}");
  signature(int,"pub fn to_atomic_ordering(self)->AtomicOrdering");
  signature(int,"pub enum AtomicOrdering{Relaxed=0,Release=1,Acquire=2,AcqRel=3,SeqCst=4,}");
  signature(find(s,"ty::GenericArgs").owner,"pub fn const_at(&self,i:usize)->ty::Const<'tcx>");
  const c=find(s,"ty::Const").owner;
  signature(c,"pub type Const<'tcx> = ir::Const<TyCtxt<'tcx>>;");
  signature(find(c,"ir::Const").owner,"pub fn to_value(self)->I::ValueConst");
  const v=find(s,"ty::Value").owner;
  signature(v,"pub fn to_branch(self)->&'tcx [ty::Const<'tcx>]");
  signature(v,"pub fn to_leaf(self)->ScalarInt");
  const result=binding(s,"InterpResult","struct").owner;
  need(result===binding(s,"interp_ok","fn").owner,"unexpected success constructor");
  signature(result,"pub fn interp_ok<'tcx,T>(x:T)->InterpResult<'tcx,T>{InterpResult::new(Ok(x))}");
  signature(binding(s,"span_bug","macro").owner,"pub macro span_bug($span:expr,$($arg:tt)+){$crate::macros::bug_impl(Some($span),std::format_args!($($arg)+),Location::caller())}");
  inputMethod(ctx,cx,inherent,"fn cur_span(&self)->Span");
  inputMethod(ctx,cx,inherent,"fn dump_place(&self,place:&PlaceTy<'tcx,M::Provenance>)->PlacePrinter<'_,'tcx,M>");
  inputMethod(ctx,cx,inherent,"fn return_to_block(&mut self,target:Option<mir::BasicBlock>)->InterpResult<'tcx>");
  inputMethod(ctx,place,placeImpl,"fn deref_pointer(&self,src:&impl Projectable<'tcx,M::Provenance>,)->InterpResult<'tcx,MPlaceTy<'tcx,M::Provenance>>");
  inputMethod(ctx,place,placeImpl,"fn write_scalar(&mut self,val:impl Into<Scalar<M::Provenance>>,dest:&impl Writeable<'tcx,M::Provenance>,)->InterpResult<'tcx>");
  inputMethod(ctx,place,placeImpl,"fn write_immediate(&mut self,src:Immediate<M::Provenance>,dest:&impl Writeable<'tcx,M::Provenance>,)->InterpResult<'tcx>");
  inputMethod(ctx,operand,inherent,"fn read_immediate(&self,op:&impl Projectable<'tcx,M::Provenance>,)->InterpResult<'tcx,ImmTy<'tcx,M::Provenance>>");
  need(new Set(symbols).size===symbols.length,"duplicate symbols");
  const fields=symbols.map(name=>{
    const value=s.find(["sym",name])?.symbolValue;
    need(value!==undefined,"unknown symbol "+name);
    return "    "+name+":"+JSON.stringify(value)+",";
  });
  return ctx.provide(s,"api",`
import {BinOp} from "@rc2ts/mir";
export {BinOp};
export {trace,type usize,type bool} from "@rc2ts/flow";
export {type Option} from "@rc2ts/compat";

export type Symbol=string;
export namespace mir{export type BasicBlock=number;}
export const AtomicOrdering={Relaxed:0,Release:1,Acquire:2,AcqRel:3,SeqCst:4} as const;
export type AtomicOrdering=typeof AtomicOrdering[keyof typeof AtomicOrdering];
export namespace ty{
    export interface ScalarInt{to_atomic_ordering():AtomicOrdering}
    export interface Value<tcx>{to_branch():readonly Const<tcx>[];to_leaf():ScalarInt}
    export interface Const<tcx>{to_value():Value<tcx>}
    export interface GenericArgs<tcx>{const_at(i:number):Const<tcx>}
}
export function span_bug(span:object,pattern:string,name?:Symbol):never{
    throw Error(name===undefined?pattern:pattern.replace("{intrinsic_name}",()=>name),{cause:span});
}
export function unreachable():never{throw Error("entered unreachable code");}

// InterpResult failures are thrown by the interpreter supplied by the caller.
// The dispatcher uses only ? and return, so no error is caught or reboxed.
export type InterpResult<tcx,T=void>=T;
export function interp_ok<T>(x:T){return x;}

export type Scalar<P>={tag:"Int";data:bigint;size:number}|{tag:"Ptr";ptr:P;size:number};
export const Scalar={
    from_bool(b:boolean){return {tag:"Int",data:b?1n:0n,size:1} as const;},
};
export type Immediate<P>={tag:"ScalarPair";first:Scalar<P>;second:Scalar<P>};
export const Immediate={
    ScalarPair<P>(first:Scalar<P>,second:Scalar<P>):Immediate<P>{return {tag:"ScalarPair",first,second};},
};
export type AtomicRmwOp={tag:"MirOp";op:BinOp;neg:boolean}|{tag:"Max"|"Min"|"Swap"};
export const AtomicRmwOp={
    MirOp({op,neg}:{op:BinOp;neg:boolean}):AtomicRmwOp{return {tag:"MirOp",op,neg};},
    Max:{tag:"Max"},Min:{tag:"Min"},Swap:{tag:"Swap"},
} as const;

// Only the caller can inspect the interpreter-owned operands and layouts.
export interface PlaceTy<tcx,P>{readonly place:object;readonly layout:object}
export interface OpTy<tcx,P>{readonly op:object;readonly layout:object}
export interface MPlaceTy<tcx,P>{readonly mplace:object;readonly layout:object}
export interface ImmTy<tcx,P>{readonly imm:object;readonly layout:object}
export interface InterpCx<tcx,M extends Machine<tcx>>{
    readonly M:M;
    cur_span():object;
    dump_place(dest:PlaceTy<tcx,M["Provenance"]>):object;
    deref_pointer(ptr:OpTy<tcx,M["Provenance"]>):MPlaceTy<tcx,M["Provenance"]>;
    read_immediate(op:OpTy<tcx,M["Provenance"]>):ImmTy<tcx,M["Provenance"]>;
    write_scalar(v:Scalar<M["Provenance"]>,dest:PlaceTy<tcx,M["Provenance"]>):void;
    write_immediate(v:Immediate<M["Provenance"]>,dest:PlaceTy<tcx,M["Provenance"]>):void;
    return_to_block(target:mir.BasicBlock|null):void;
}
type Order=AtomicOrdering;
export interface Machine<tcx>{
    readonly Provenance:unknown;
    atomic_load(cx:InterpCx<tcx,this>,p:MPlaceTy<tcx,this["Provenance"]>,ord:Order):Scalar<this["Provenance"]>;
    atomic_store(cx:InterpCx<tcx,this>,p:MPlaceTy<tcx,this["Provenance"]>,v:ImmTy<tcx,this["Provenance"]>,ord:Order):void;
    atomic_rmw(cx:InterpCx<tcx,this>,p:MPlaceTy<tcx,this["Provenance"]>,op:AtomicRmwOp,v:ImmTy<tcx,this["Provenance"]>,ord:Order):Scalar<this["Provenance"]>;
    atomic_compare_exchange(cx:InterpCx<tcx,this>,p:MPlaceTy<tcx,this["Provenance"]>,old:ImmTy<tcx,this["Provenance"]>,v:ImmTy<tcx,this["Provenance"]>,weak:boolean,success:Order,failure:Order):[Scalar<this["Provenance"]>,boolean];
    atomic_fence(cx:InterpCx<tcx,this>,ord:Order,singlethread:boolean):void;
}
export const sym={
${fields.join("\n")}
} as const;
`.trimStart());
}
