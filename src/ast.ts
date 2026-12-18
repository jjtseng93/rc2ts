export {Ident,Span} from "./parse-compat";
export {type bool,Box,type Option} from "./compat";
export type {AttrKind,AttrStyle,GenericArgs,RestrictionKind,
  ExprKind,LocalKind,PatKind,GenericParamKind,GenericBounds,WherePredicateKind} from "../output/rustc_ast/src/ast.types";
export type {Variant} from "./compat";

// Unit and payload variants share their field layout in native builds.
export function unit<K extends string>(tag:K) { return {tag,data:null}; }
export function variant<T>() {
  return <K extends string>(tag:K)=>(value:T)=>({tag,data:value});
}

export type ThinVec<T>=T[];
export function thin_vec<T>(value:T):ThinVec<T> { return [value]; }
export type AttrId=number;
export type NodeId=number;
// NodeId::MAX uses the default upper bound from rustc_index_macros::newtype.
export const DUMMY_NODE_ID:NodeId=0xffff_ff00;
declare const lazy:unique symbol;
export type LazyTokenStream={readonly [lazy]:true};

export {Ok} from "./stream";
export function matches(kind:unknown,a:number,b:number) { return kind===a || kind===b; }
export function unsupported():never { throw SyntaxError("unsupported statement expression"); }

// Tuple types can carry arrays. Keep those payloads separate from statement
// records so the native compiler can track their shapes independently.
export function arg<T>() {
  return <K extends string>(tag:K)=>(arg:T)=>({tag,arg});
}
export function ret<T>() {
  return <K extends string>(tag:K)=>(ret:T)=>({tag,ret});
}
export function marked<T>() {
  return <K extends string>(tag:K)=>(span:T)=>({tag,span});
}
export function entry<T>() {
  return <K extends string>(tag:K)=>(item:T)=>({tag,item});
}
