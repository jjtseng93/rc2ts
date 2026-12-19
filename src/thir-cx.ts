import {LateContext} from "./lint";
import type {Expectation,CallArgs,Ty as InferredTy} from "./typeck";
import {TypeLimits} from "../output/rustc_lint/src/types.partial";
import {FnCtxt} from "../output/rustc_hir_typeck/src/fallback.partial";
import type {LoweredFunction} from "./driver";
import type {Expr} from "./lowering-hir";
import type {Res} from "./hir";
import type {HirId} from "./lowering-hir";
import type {LocalDefId} from "./hir-id";
export * as hir from "./lowering-hir";
export {region,type Ty,type Box,type Span,type HirId} from "./thir";
export type {LocalDefId} from "./hir-id";
export {Definition} from "./lowering";
export type {Res} from "./hir";
export type {Option,bool} from "./compat";
export * from "../output/rustc_middle/src/thir.partial";

export class TypeckResults extends FnCtxt {
  // Preserve HIR preorder for TypeLimits. Check the final type of a literal
  // only after the uses of its binding and numeric fallback are known.
  private readonly lintNodes:Expr<unknown>[]=[];
  check_expr_with_expectation_and_args(expr:Expr<unknown>,expected:Expectation,args:CallArgs|null):InferredTy{
    const tag=expr.kind.tag;
    if(tag==="Lit" || tag==="Unary" || tag==="Binary")this.lintNodes.push(expr);
    return super.check_expr_with_expectation_and_args(expr,expected,args);
  }
  check_limits(){
    const pass=TypeLimits.new(),cx=new LateContext(this);
    for(const e of this.lintNodes){
      TypeLimits.check_expr(pass,cx,e);
      if(e.kind.tag==="Lit")TypeLimits.check_lit(pass,cx,e.hir_id,e.kind.literal,false);
    }
    this.lintNodes.length=0;
  }
  liberated_fn_sigs(){return {inputs:[],output:"()"};}
}

export class TyCtxt<tcx>{
  constructor(private readonly fn:LoweredFunction){}
  hir_body_owned_by(def:LocalDefId){
    if(this.fn.id.hir_id.owner.def_id.local_def_index!==def.local_def_index)throw Error("body owner");
    return this.fn.body;
  }
  typeck(def:LocalDefId){
    const body=this.hir_body_owned_by(def);
    if(body.params.length)throw SyntaxError("parameters");
    const results=new TypeckResults();
    results.check_expr_has_type_or_error(body.value,results.tcx.types.unit);
    results.type_inference_fallback();
    results.check_limits();
    for(const warning of results.warnings)console.error("warning: "+warning);
    return results;
  }
  alloc_steal_thir<T>(thir:T){return thir;}
}

import type {Thir,ExprId,BlockSafety as Safety} from "../output/rustc_middle/src/thir.partial";
export abstract class Base<tcx>{
  abstract mirror_expr(expr:Expr<tcx>):ExprId;
  constructor(readonly tcx:TyCtxt<tcx>,readonly thir:Thir<tcx>,readonly typeck_results:TypeckResults){}
  user_args_applied_to_res(_id:HirId,_res:Res){return null;}
}
export const BlockSafety={
  Safe:{tag:"Safe"} as const,
  get BuiltinUnsafe():Safety{return {tag:"BuiltinUnsafe"};},
  ExplicitUnsafe(data:HirId):Safety{return {tag:"ExplicitUnsafe",data};}
};
export type Result<T,E>=T;
export type Steal<T>=T;
export type ErrorGuaranteed=never;
export const Ok=<T>(value:T)=>value;
export function invalid():never{throw SyntaxError("unknown block safety");}
export const StmtKind={
  Expr({scope,expr}:{scope:import("./thir").region.Scope,expr:ExprId}){
    return {tag:"Expr" as const,scope,expr};
  }
};
import type {ExprKind as Kind, BlockId} from "../output/rustc_middle/src/thir.partial";
import type {Lit} from "./lowering-hir";
// Use the same payload positions across all active variants for native inference.
export const ExprKind={
  Scope({region_scope,value,hir_id}:Omit<Extract<Kind<unknown>,{tag:"Scope"}>,"tag">){
    return {tag:"Scope" as const,region_scope,value,hir_id,ty:null,fun:null,args:null,from_hir_call:null,fn_span:null,block:null,lit:null,neg:null,user_ty:null};
  },
  Call({ty,fun,args,from_hir_call,fn_span}:Omit<Extract<Kind<unknown>,{tag:"Call"}>,"tag">){
    return {tag:"Call" as const,region_scope:null,value:null,hir_id:null,ty,fun,args,from_hir_call,fn_span,block:null,lit:null,neg:null,user_ty:null};
  },
  Block({block}:{block:BlockId}){
    return {tag:"Block" as const,region_scope:null,value:null,hir_id:null,ty:null,fun:null,args:null,from_hir_call:null,fn_span:null,block,lit:null,neg:null,user_ty:null};
  },
  Literal({lit,neg}:{lit:Lit,neg:boolean}){
    return {tag:"Literal" as const,region_scope:null,value:null,hir_id:null,ty:null,fun:null,args:null,from_hir_call:null,fn_span:null,block:null,lit,neg,user_ty:null};
  },
  ZstLiteral({user_ty}:{user_ty:null}){
    return {tag:"ZstLiteral" as const,region_scope:null,value:null,hir_id:null,ty:null,fun:null,args:null,from_hir_call:null,fn_span:null,block:null,lit:null,neg:null,user_ty};
  }
};
export type ExprKind<tcx>=Kind<tcx>;
