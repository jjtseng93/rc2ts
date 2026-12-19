import {Scalar} from "./ast";
import {BlockSafety} from "./thir-cx";
import type {Thir,Expr,ExprKind,BlockId,ExprId} from "../output/rustc_middle/src/thir.partial";
import type {HirId,region,Span} from "./thir";
import type {Spanned,BasicBlock} from "./mir";
import type * as mir from "../output/rustc_middle/src/mir/syntax.partial";
import {SourceInfo} from "./mir-cfg";
import {CFG} from "../output/rustc_mir_build/src/builder/cfg.partial";
export {CallSource} from "../output/rustc_middle/src/mir/syntax.partial";
export type {BasicBlock,ExprId};

export type BlockAnd<T>={block:BasicBlock,value:T};
export const BlockAnd={
  and<T>(block:BasicBlock,value:T):BlockAnd<T>{return {block,value};},
  unit(block:BasicBlock):BlockAnd<void>{return {block,value:undefined};}
};
export function unpack<T>(set:(block:BasicBlock)=>void,result:BlockAnd<T>):T{
  set(result.block);
  return result.value;
}
export type Place<tcx>=mir.Place<tcx>;
export const Place={from(local:number):Place<unknown>{return {local,projection:[]};}};
export type Operand<tcx>=mir.Operand<tcx>;
export const Operand={
  Constant<tcx>(data:mir.ConstOperand<tcx>):Operand<tcx>{return new Constant(data);},
  Move<tcx>(data:Place<tcx>):Operand<tcx>{return new Move(data);}
};
export type TempLifetime={temp_lifetime:region.Scope|null,backwards_incompatible:null};
export type LocalInfo<tcx>=number;
export const LocalInfo={Boring:0};
export enum NeedsTemporary{No,Maybe}
export enum Mutability{Mut,Not}
export const LintLevel={Explicit(hir_id:HirId){return hir_id;}};
export const Category={
  Constant:0,
  of(kind:ExprKind<unknown>){return kind.tag==="Literal" || kind.tag==="ZstLiteral"?0:1;}
};

export abstract class BuilderBase<tcx>{
  readonly cfg=new CFG<tcx>();
  readonly local_decls:string[]=["()"];
  private scope:region.Scope|null=null;
  private moved=new Set<number>();
  readonly diverging:BasicBlock[]=[];
  constructor(readonly thir:Thir<tcx>){}
  abstract expr_into_dest(destination:Place<tcx>,block:BasicBlock,id:ExprId):BlockAnd<void>;
  source_info(span:Span){return SourceInfo.outermost(span);}
  local_scope(){return this.scope;}
  // Separate callback sites keep each recursive entry monomorphic in Bun AOT.
  in_scope<T>(region:{region_scope:region.Scope,source_info:SourceInfo},lint:HirId,f:()=>T):T{
    const prev=this.scope;
    this.scope=region.region_scope;
    try{return f();}finally{this.scope=prev;}
  }

  in_as_operand_scope<T>(region:{region_scope:region.Scope,source_info:SourceInfo},lint:HirId,f:()=>T):T{
    const prev=this.scope;
    this.scope=region.region_scope;
    try{return f();}finally{this.scope=prev;}
  }

  in_as_call_operand_scope<T>(region:{region_scope:region.Scope,source_info:SourceInfo},lint:HirId,f:()=>T):T{
    const prev=this.scope;
    this.scope=region.region_scope;
    try{return f();}finally{this.scope=prev;}
  }
  // No coverage instrumentation or drop glue on this path.
  push_coverage_point_for_expr(block:BasicBlock,source_info:SourceInfo,hir_id:HirId){}
  diverge_from(block:BasicBlock){this.diverging.push(block);}
  record_operands_moved(args:Spanned<Operand<tcx>>[]){
    for(const arg of args){
      if(!(arg instanceof Argument))throw TypeError();
      const op=arg.node;
      if(op instanceof Move){
        if(this.moved.has(op.data.local))throw Error("moved operand");
        this.moved.add(op.data.local);
      }
    }
  }
  as_constant(expr:Expr<tcx>):mir.ConstOperand<tcx>{
    const {kind,span,ty}=expr;
    if(kind.tag==="Literal" && !kind.neg && ty==="&str" && kind.lit.node instanceof Scalar && typeof kind.lit.node.first==="string")
      return {span,user_ty:null,const_:{ty,value:kind.lit.node.first}};
    if(kind.tag==="ZstLiteral" && kind.user_ty===null)
      return {span,user_ty:null,const_:{ty,value:null}};
    throw SyntaxError("unsupported MIR constant");
  }
  as_temp(block:BasicBlock,scope:TempLifetime,id:ExprId,mutability:Mutability):BlockAnd<number>{
    const local=this.local_decls.length;this.local_decls.push(this.thir.exprs.get(id).ty);
    const result=this.expr_into_dest(Place.from(local),block,id);
    return new Temp(result.block,local);
  }
  ast_block(destination:Place<tcx>,block:BasicBlock,id:BlockId,source:SourceInfo):BlockAnd<void>{
    const data=this.thir.blocks.get(id);
    if(data.targeted_by_break || data.expr!==null || data.safety_mode!==BlockSafety.Safe)throw SyntaxError("unsupported MIR block");
    for(const stmt of data.stmts){
      const kind=this.thir.stmts.get(stmt).kind;
      if(kind.tag!=="Expr" || this.thir.exprs.get(kind.expr).ty!=="()")throw SyntaxError("expected unit statement");
      block=this.as_temp(block,{temp_lifetime:kind.scope,backwards_incompatible:null},kind.expr,Mutability.Mut).block;
    }
    return BlockAnd.unit(block);
  }
  build(expr:ExprId){
    const start=this.cfg.start_new_block();
    const result=this.expr_into_dest(Place.from(0),start,expr);
    // Match the Call layout for native property access. Only tag is meaningful here.
    const ret={tag:"Return" as const,func:null,args:[],destination:null,target:null,unwind:null,call_source:null,fn_span:null};
    this.cfg.terminate(result.block,this.source_info(this.thir.exprs.get(expr).span),ret);
    return {basic_blocks:this.cfg.into_basic_blocks(),local_decls:this.local_decls};
  }
}
class Temp{constructor(public block:number,public value:number){}}
export class Constant<tcx>{
  readonly tag="Constant";
  constructor(readonly data:mir.ConstOperand<tcx>){}
}
export class Move<tcx>{
  readonly tag="Move";
  constructor(readonly data:Place<tcx>){}
}
export class Argument<tcx>{
  constructor(readonly node:Operand<tcx>,readonly span:Span){}
}
