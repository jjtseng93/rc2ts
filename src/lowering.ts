import {Arena} from "./lowering-hir";
import type {Res as Resolution} from "./hir";
import {Span} from "./parse-compat";
import type {LocalDefId} from "./hir-id";
export * as hir from "./lowering-hir";
export * as ast from "../output/rustc_ast/src/ast.partial";
export {Ident,Span,type Symbol} from "./parse-compat";
export {type LocalDefId} from "./hir-id";
export {HirId} from "../output/rustc_hir_id/src/lib.partial";
export {type Option,Some,None,type bool} from "./compat";
export type {$hir} from "./hir";
export class Definition {
  readonly tag="Def" as const;
  constructor(readonly kind:string,readonly id:string){}
}
export class Primitive {
  readonly tag="PrimTy" as const;
  readonly name:string;
  constructor(name:string){this.name=String(name);}
}
export class Failure {readonly tag="Err" as const;}
export class Binding<T>{readonly tag="Local" as const;constructor(readonly id:T){}}
export const Res={
  Def(kind:string,id:LangItem):Definition{return new Definition(kind,id.name());},
  Local<Id>(id:Id){return new Binding(id);},
  PrimTy(name:string){return new Primitive(name);},
  get Err():Failure{return new Failure();}
};
export class LangItem {
  constructor(private readonly symbol:string,readonly target:string){}
  name(){return this.symbol;}
}
// Until crate metadata is loaded, keep the language item's symbolic identity.
export class TyCtxt {
  readonly hir_arena=new Arena();
  readonly partial_res_map=new Map<number,PartialRes>();
  readonly sess={opts:{incremental:null}};
  require_lang_item(lang_item:LangItem,_span:Span){return lang_item;}
  def_kind(def_id:LangItem){return def_id.target;}
}
export type DesugaringKind={tag:"FormatLiteral",is_source_literal_for_diagnostics_only:boolean};
export const marks=new WeakMap<Span,{reason?:DesugaringKind,owner:LocalDefId}>();
export function mark_with_reason(span:Span,reason:DesugaringKind,owner:LocalDefId){
  const result=Span.with_lo(span,span.lo);
  marks.set(result,{reason,owner});
  return result;
}
export function with_parent(span:Span,parent:LocalDefId){
  const result=Span.with_lo(span,span.lo);
  marks.set(result,{owner:parent});
  return result;
}
export function assert_ne(a:number,b:number){if(a===b)throw Error("owner slot");}

export {DUMMY_NODE_ID,type NodeId} from "./ast";
export {Stmt} from "../output/rustc_ast/src/ast.partial";
export type {Block,BlockCheckMode,Expr,Path,PathSegment,QSelf} from "../output/rustc_ast/src/ast.partial";
export {UnsafeSource} from "../output/rustc_ast/src/ast.partial";
export type {FormatArgs} from "../output/rustc_ast/src/format.partial";
export type Res<Id=number>=Resolution<Id>;

export class PartialRes {
  constructor(private readonly base:Resolution<number>,private readonly unresolved=0){}
  static with_unresolved_segments(base:Resolution<number>,count:number){return new PartialRes(base,count);}
  base_res(){return this.base;}
  unresolved_segments(){return this.unresolved;}
  expect_full_res(){
    if(this.unresolved)throw Error("unresolved segments");
    return this.base;
  }
}
export enum ParamMode { Optional, Explicit }
export enum AllowReturnTypeNotation { No, Yes }
export enum GenericArgsMode { Err, Silence }
export enum ImplTraitPosition { Path, Variable }
export const ImplTraitContext={Disallowed(position:ImplTraitPosition){return position;}};
export type ImplTraitContext=ImplTraitPosition;
export type TraitBoundModifiers=never;

export function assert_eq(a:import("./lowering-hir").OwnerId,b:import("./lowering-hir").OwnerId){
  if(a.def_id.local_def_index!==b.def_id.local_def_index)throw Error("HIR owner mismatch");
}
export type {FnDecl,FnContract} from "../output/rustc_ast/src/ast.partial";
export type {LoweringContext as BlockContext} from "../output/rustc_ast_lowering/src/expr.partial";

export type {CoroutineMarker} from "../output/rustc_ast/src/ast.partial";
export namespace rustc_attr_ir { export type Attribute=never; }

export {Ty} from "../output/rustc_ast/src/ast.partial";
export type {Local,Pat,BindingMode,BinOp,AssignOp} from "../output/rustc_ast/src/ast.partial";
export type {LoweringContext as PathContext} from "../output/rustc_ast_lowering/src/path.partial";
export * as LitKind from "../output/rustc_ast/src/util/literal.partial";
export * as token from "../output/rustc_ast/src/token.partial";
export {UnOp} from "../output/rustc_ast/src/ast.partial";
export {respan} from "./expr";
export type {ByteSymbol} from "./format-bytes";
