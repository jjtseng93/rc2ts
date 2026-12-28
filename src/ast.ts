export {Ident,Span,diagnostics} from "./token-compat";
export {type bool,type usize,Box,type Option,type Vec} from "./compat";
export type {GenericArgs,RestrictionKind,
  GenericParamKind,GenericBounds,WherePredicateKind} from "../output/rustc_ast/src/ast.types";
export type {Variant} from "./compat";

// Unit and payload variants share their field layout in native builds.
export function unit<K extends string>(tag:K) { return {tag,data:null,expr:null,local:null}; }
export function variant<T>() {
  return <K extends string>(tag:K)=>(value:T)=>({tag,data:value,expr:null,local:null});
}

export type ThinVec<T>=T[];
export function thin_vec<T>(value:T):ThinVec<T> { return [value]; }
export type AttrId=number;
export const AttrId={
  from_u32(id:number):AttrId {
    if(!Number.isInteger(id) || id<0 || id>0xffff_ff00)throw RangeError("AttrId out of range");
    return id;
  },
};
export type NodeId=number;
// NodeId::MAX uses the default upper bound from rustc_index_macros::newtype.
export const DUMMY_NODE_ID:NodeId=0xffff_ff00;
declare const lazyStream:unique symbol;
export type LazyTokenStream={readonly [lazyStream]:true};

export {Ok} from "./stream";
export function matches(kind:unknown,a:number,b:number) { return kind===a || kind===b; }
export function unsupported():never { throw SyntaxError("unsupported statement expression"); }

export function ret<T>() {
  return <K extends string>(tag:K)=>(ret:T)=>({tag,ret});
}
export function marked<T>() {
  return <K extends string>(tag:K)=>(span:T)=>({tag,span});
}
export function entry<T>() {
  return <K extends string>(tag:K)=>(item:T)=>({tag,item});
}
export function dual<A,B>() {
  return <K extends string>(tag:K)=>(first:A,second:B)=>payload(tag,null,null,null,null,first,second,null,null,null,null,null,null,null,null,null,null);
}
export type PResult<T>=T;
// Keep distinct payload types at a fixed offset for native inference.
export function call<A,B>() {
  return <K extends string>(tag:K)=>(fun:A,args:B)=>payload(tag,fun,args,null,null,null,null,null,null,null,null,null,null,null,null,null,null);
}
export function mac<A>() {
  return <K extends string>(tag:K)=>(mac:A)=>payload(tag,null,null,mac,null,null,null,null,null,null,null,null,null,null,null,null,null);
}
export function expr<A>() {
  return <K extends string>(tag:K)=>(expr:A)=>({tag,data:null,expr,local:null});
}
export function lit<T>() {
  return <K extends string>(tag:K)=>(lit:T)=>payload(tag,null,null,null,lit,null,null,null,null,null,null,null,null,null,null,null,null);
}
export function unary<A,B>() {
  return <K extends string>(tag:K)=>(op:A,operand:B)=>payload(tag,null,null,null,null,null,null,op,operand,null,null,null,null,null,null,null,null);
}
export type {Symbol,u8} from "./compat";
export {Pair,pair} from "./stream";
export type {FormatArgs} from "../output/rustc_ast/src/format.partial";
export function fmt<T>() {
  return <K extends string>(tag:K)=>(fmt:T)=>payload(tag,null,null,null,null,null,null,null,null,fmt,null,null,null,null,null,null,null);
}

export {cases,arms} from "./compat";
export type Spanned<T>={node:T,span:import("./token-compat").Span};
export function triple<A,B,C>(){
  return <K extends string>(tag:K)=>(first:A,second:B,third:C)=>payload(tag,null,null,null,null,null,null,null,null,null,first,second,third,null,null,null,null);
}
// Only by-value identifier patterns are projected. BindingMode's remaining
// discriminant is the mutability of the binding.
export {Mutability,IntTyImpl,UintTyImpl,FloatTyImpl} from "../output/rustc_ast_ir/src/lib.partial";

export function inner<T>(){
  return <K extends string>(tag:K)=>(inner:T)=>payload(tag,null,null,null,null,null,null,null,null,null,null,null,null,inner,null,null,null);
}

// Keep a single allocation site for the active AST variants. Distinct
// columns prevent paths, statements and operator operands from merging in
// native inference. The tag still narrows each constructor's generic types.
function payload<K,F,A,M,L,X,Y,U,E,T,P,Q,R,I,W,D,C>(
  tag:K,fun:F,args:A,mac:M,lit:L,first:X,second:Y,op:U,operand:E,fmt:T,one:P,two:Q,three:R,inner:I,eq:W,data:D,closure:C,
){
  return {tag,fun,args,mac,lit,first,second,op,operand,fmt,one,two,three,inner,eq,data,closure};
}

// Do not mix local declarations, their initializers or identifier patterns
// with the macro statement payload or the operands of binary expressions.
export function local<T>(){
  return <K extends string>(tag:K)=>(local:T)=>({tag,data:null,expr:null,local});
}
export function decl<K extends string>(tag:K){return {tag,init:null};}
export function wild<K extends string>(tag:K){return {tag,mode:null,ident:null,sub:null};}
export function init<T>(){
  return <K extends string>(tag:K)=>(init:T)=>({tag,init});
}
export function binding<A,B,C>(){
  return <K extends string>(tag:K)=>(mode:A,ident:B,sub:C)=>({tag,mode,ident,sub});
}

export type Pu128=bigint;
export class Scalar<K,A,B>{
  constructor(readonly tag:K,readonly first:A,readonly second:B){}
}
export function scalar<A,B=null>(){
  return <K extends string>(tag:K)=>(first:A,second:B=null as B)=>new Scalar(tag,first,second);
}

export function assign<A,B,C>(){
  return <K extends string>(tag:K)=>(lhs:A,rhs:B,eq:C)=>payload(tag,null,null,null,null,null,null,null,null,null,null,lhs,rhs,null,eq,null,null);
}

export function tuple<A>(){
  return <K extends string>(tag:K)=>(args:A)=>payload(tag,null,args,null,null,null,null,null,null,null,null,null,null,null,null,null,null);
}

// Tuple types can carry arrays. Keep those payloads separate from statement
// records so the native compiler can track their shapes independently.
function tyShape<K,A,B,C,P>(tag:K,arg:A,first:B,second:C,parent:P){return {tag,arg,first,second,parent};}
export function arg<A>() {return <K extends string>(tag:K)=>(arg:A)=>tyShape(tag,arg,null,null,null);}
export function tyPath<A,B>() {return <K extends string>(tag:K)=>(first:A,second:B)=>tyShape(tag,null,first,second,null);}
export function tyUnit<K extends string>(tag:K){return tyShape(tag,null,null,null,null);}
export function parent<T>(){return <K extends string>(tag:K)=>(parent:T)=>tyShape(tag,null,null,null,parent);}
export type {ByteSymbol} from "./format-bytes";

export function requiresSemi(expr:import("../output/rustc_ast/src/ast.partial").Expr){
  const k=expr.kind;
  if(k.tag==="Block")return false;
  if(k.tag!=="Call" || k.fun.kind.tag!=="Path")return true;
  const id=k.fun.kind.second.segments[0].ident.name;
  return id!=="$if" && id!=="$loop" && id!=="$while";
}
export type {ErrorGuaranteed} from "./builtin";
export type {Movability} from "../output/rustc_ast_ir/src/lib.Movability.enum";

// Paths which only lower functions must reject other item payloads before
// reading a signature or a body.
export function functionItem(kind:import("../output/rustc_ast/src/ast.partial").ItemKind){
  if(kind.tag!=="Fn")throw SyntaxError("expected function item, got "+kind.tag);
  return kind.item;
}

export function operand<T>(){
  return <K extends string>(tag:K)=>(data:T)=>payload(tag,null,null,null,null,null,null,null,null,null,null,null,null,null,null,data,null);
}
export function closure<T>(){
  return <K extends string>(tag:K)=>(closure:T)=>payload(tag,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,closure);
}
