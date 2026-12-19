import {Definition} from "./lowering";
import type {LoweredFunction} from "./driver";
import type {Expr,QPath} from "./lowering-hir";
import type {Res} from "./hir";
import type {HirId} from "./lowering-hir";
import type {LocalDefId} from "./hir-id";
import sysroot from "../output/@deps/sysroot-std/macros.data";
export * as hir from "./lowering-hir";
export {region,type Ty,type Box,type Span,type HirId} from "./thir";
export type {LocalDefId} from "./hir-id";
export type {Res} from "./hir";
export type {Option,bool} from "./compat";
export * from "../output/rustc_middle/src/thir.partial";

// Symbolic function identities stand in for interned FnDef types. Only
// concrete function items without substitutions or adjustments are accepted.
export class TypeckResults {
  private readonly functions=new Map<number,string>();
  qpath_res(path:QPath<unknown>,id:HirId):Res{
    if(path.tag==="Resolved"){
      const res=path.resolved.res;
      if(res instanceof Definition){
        for(const entry of sysroot.paths)if(entry.kind==="Fn" && entry.id===res.id)return {tag:"Def",kind:entry.kind,id:entry.id};
      }
    }else if(path.ty.kind.tag==="Path"){
      const base=path.ty.kind.path;
      if(base.tag==="Resolved" && base.resolved.res instanceof Definition &&
         base.resolved.res.id==="format_arguments" && path.segment.ident.name==="from_str"){
        return {tag:"Def",kind:"AssocFn",id:"core::fmt::Arguments::from_str"};
      }
    }
    throw SyntaxError("unresolved THIR path "+id.local_id.index());
  }
  expr_ty(expr:Expr<unknown>):string{
    const kind=expr.kind;
    switch(kind.tag){
      case "Path":return this.function_type(expr);
      case "Call":{
        const callee=this.function_type(kind.callee);
        if(kind.args.length!==1)throw SyntaxError("unsupported signature");
        return callee==="core::fmt::Arguments::from_str"?"core::fmt::Arguments":"()";
      }
      case "Block":return kind.block.expr?this.expr_ty(kind.block.expr):"()";
      case "Lit":return "&str";
      default:throw SyntaxError("unsupported HIR type");
    }
  }
  private function_type(expr:Expr<unknown>){
    if(expr.kind.tag!=="Path")throw SyntaxError("indirect call");
    const res=this.qpath_res(expr.kind.path,expr.hir_id);
    if(res.tag!=="Def")throw SyntaxError("function");
    this.functions.set(expr.hir_id.local_id.index(),res.id);
    return res.id;
  }
  node_type(id:HirId){
    const ty=this.functions.get(id.local_id.index());
    if(ty===undefined)throw Error("unknown node type");
    return ty;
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
    if(this.hir_body_owned_by(def).params.length)throw SyntaxError("parameters");
    return new TypeckResults();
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
