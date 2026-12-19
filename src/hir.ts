import {IntTyImpl,UintTyImpl,FloatTyImpl} from "../output/rustc_ast_ir/src/lib.partial";
import {sym} from "../output/rustc_span/src/symbol.partial";
export {IntTy,UintTy,FloatTy} from "../output/rustc_ast_ir/src/lib.partial";
export {sym};
export const Self={Int:IntTyImpl.name_str,Uint:UintTyImpl.name_str,Float:FloatTyImpl.name_str,
  Str:sym.str,Bool:sym.bool,Char:sym.char};
import type {HirId} from "../output/rustc_hir_id/src/lib.partial";
export type {HirId,OwnerId} from "../output/rustc_hir_id/src/lib.partial";
export type {Ident,Span} from "./parse-compat";
export type {Label,LitKind,BindingMode,BinOp,AssignOp,UnOp} from "../output/rustc_ast/src/ast.partial";
export {None,type Variant as Enum,type bool,type Option} from "./compat";
export {variant as one} from "./ast";
export type Spanned<T>={span:import("./parse-compat").Span,node:T};
export type Res<Id=HirId>={tag:"Def",kind:string,id:string}|{tag:"Err"}|import("./lowering").Binding<Id>|{tag:"PrimTy",name:string};
// No generic arguments or associated constraints on the literal path.
export type GenericArg<hir>=never;
export type AssocItemConstraint<hir>=never;
export type hir=unknown;
export type $hir<T>=T extends [infer E]?readonly E[]:T;
export {DUMMY_SP} from "./parse-compat";
export type {usize} from "./compat";
export type {LocalDefId} from "./hir-id";
export type ParamName=never;
export type GenericParamKind<hir>=never;
export type WherePredicateKind<hir>=never;

// Keep payloads in distinct slots, with a uniform layout within each union.
export class BindingPat<A,B,C,D> {
  readonly tag="Binding" as const;
  constructor(readonly annotation:A,readonly binding_id:B,readonly ident:C,readonly sub:D){}
}
export const Kind={
  Tup<T>(){return (tuple:T)=>expression("Tup" as const,null,null,null,null,null,null,null,null,null,null,null,tuple);},
  Let<A>(){return (local:A)=>({tag:"Let" as const,statement:null,local});},
  Binding<A,B,C,D>(){return (annotation:A,binding_id:B,ident:C,sub:D)=>new BindingPat(annotation,binding_id,ident,sub);},
  Binary<A,B,C>(){return (op:A,lhs:B,rhs:C)=>expression("Binary" as const,null,null,null,null,null,null,op,lhs,rhs,null,null,null);},
  Unary<A,B>(){return (op:A,operand:B)=>expression("Unary" as const,null,null,null,null,null,null,null,null,null,operand,null,null,op);},
  Assign<A,B,C>(){return (lhs:A,rhs:B,span:C)=>expression("Assign" as const,null,null,null,null,null,null,null,lhs,rhs,null,span,null);},
  AssignOp<A,B,C>(){return (op:A,lhs:B,rhs:C)=>expression("AssignOp" as const,null,null,null,null,null,null,op,lhs,rhs,null,null,null);},
  Infer(){return ()=>expression("Infer" as const,null,null,null,null,null,null,null,null,null,null,null,null);},
  Block<A,B>(){return (block:A,label:B)=>expression("Block" as const,null,null,null,null,block,label,null,null,null,null,null,null);},
  Expr<T>(){return (statement:T)=>({tag:"Expr" as const,statement,local:null});},
  Semi<T>(){return (statement:T)=>({tag:"Semi" as const,statement,local:null});},
  UnsafeBlock<T>(){return (source:T)=>({tag:"UnsafeBlock" as const,source});},
  Lit<T>(){return (literal:T)=>expression("Lit" as const,literal,null,null,null,null,null,null,null,null,null,null,null);},
  Path<T>(){return (path:T)=>expression("Path" as const,null,path,null,null,null,null,null,null,null,null,null,null);},
  Call<A,B>(){return (callee:A,args:B)=>expression("Call" as const,null,null,callee,args,null,null,null,null,null,null,null,null);},
  Resolved<A,B>(){return (selfTy:A,resolved:B)=>({tag:"Resolved" as const,selfTy,resolved,ty:null,segment:null});},
  TypeRelative<A,B>(){return (ty:A,segment:B)=>({tag:"TypeRelative" as const,selfTy:null,resolved:null,ty,segment});}
};
// Match UnsafeBlock's field positions for native access to either variant.
export function unit<K extends string>(tag:K){return {tag,source:null};}

function expression<K,L,P,C,A,B,D,O,X,Y,U,S,T,N=null>(
  tag:K,literal:L,path:P,callee:C,args:A,block:B,label:D,
  op:O,lhs:X,rhs:Y,operand:U,span:S,tuple:T,unop:N=null as N,
){
  return {tag,literal,path,callee,args,block,label,op,lhs,rhs,operand,span,tuple,unop};
}
