export type {HirId,OwnerId} from "../output/rustc_hir_id/src/lib.partial";
export type {Ident,Span} from "./parse-compat";
export type {Label,LitKind} from "../output/rustc_ast/src/ast.partial";
export {None,type Variant as Enum,type bool,type Option} from "./compat";
export {variant as one} from "./ast";
export type Spanned<T>={span:import("./parse-compat").Span,node:T};
export type Res={tag:"Def",kind:string,id:string}|{tag:"Err"};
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
export const Kind={
  Block<A,B>(){return (block:A,label:B)=>({tag:"Block" as const,literal:null,path:null,callee:null,args:null,block,label});},
  Expr<T>(){return (statement:T)=>({tag:"Expr" as const,statement});},
  Semi<T>(){return (statement:T)=>({tag:"Semi" as const,statement});},
  UnsafeBlock<T>(){return (source:T)=>({tag:"UnsafeBlock" as const,source});},
  Lit<T>(){return (literal:T)=>({tag:"Lit" as const,literal,path:null,callee:null,args:null,block:null,label:null});},
  Path<T>(){return (path:T)=>({tag:"Path" as const,literal:null,path,callee:null,args:null,block:null,label:null});},
  Call<A,B>(){return (callee:A,args:B)=>({tag:"Call" as const,literal:null,path:null,callee,args,block:null,label:null});},
  Resolved<A,B>(){return (selfTy:A,resolved:B)=>({tag:"Resolved" as const,selfTy,resolved,ty:null,segment:null});},
  TypeRelative<A,B>(){return (ty:A,segment:B)=>({tag:"TypeRelative" as const,selfTy:null,resolved:null,ty,segment});}
};
// BlockCheckMode is the only mixed HIR enum with a unit variant here.
// Match UnsafeBlock's field positions for native access to either variant.
export function unit<K extends string>(tag:K){return {tag,source:null};}
