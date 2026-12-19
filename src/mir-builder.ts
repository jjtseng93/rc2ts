import {Place,Operand,scalarType,Constant,Move,TerminatorKind} from "./mir-values";
import {ByteSymbol} from "./format-bytes";
import {Scopes,DropKind,type SourceScopeData,type LintLevel} from "./mir-scopes";
export * from "./mir-values";
export * from "./mir-scopes";
import {Scalar} from "./ast";
export {if_} from "../output/rustc_middle/src/mir/terminator.partial";
export {LogicalOp,type Pat,type LocalVarId,type StmtId} from "../output/rustc_middle/src/thir.partial";
export {PatBinding} from "./thir-cx";
export type {BindingMode} from "./thir";
export type {BlockId};
import type {Pat} from "../output/rustc_middle/src/thir.partial";
import type {Thir,Expr,ExprKind,BlockId,ExprId} from "../output/rustc_middle/src/thir.partial";
import type {HirId,region,Span} from "./thir";
import type {Spanned,BasicBlock} from "./mir";
import type * as mir from "../output/rustc_middle/src/mir/syntax.partial";
import {SourceInfo} from "./mir-cfg";
export {SourceInfo};
import {CFG} from "../output/rustc_mir_build/src/builder/cfg.partial";
export {CallSource} from "../output/rustc_middle/src/mir/syntax.partial";
export type {BasicBlock,ExprId};

type Region={region_scope:region.Scope,source_info:SourceInfo};
export type BlockAnd<T>={block:BasicBlock,value:T};
export const BlockAnd={
  and<T>(block:BasicBlock,value:T):BlockAnd<T>{return {block,value};},
  unit(block:BasicBlock):BlockAnd<void>{return {block,value:undefined};}
};
export function unpack<T>(set:(block:BasicBlock)=>void,result:BlockAnd<T>):T{
  set(result.block);
  return result.value;
}
export type TempLifetime={temp_lifetime:region.Scope|null,backwards_incompatible:null};
export type LocalInfo<tcx>=number;
export const LocalInfo={Boring:0};
export enum NeedsTemporary{No,Maybe}
export enum Mutability{Mut,Not}
export const Category={
  Constant:0,
  of(kind:ExprKind<unknown>){return kind.tag==="Literal" || kind.tag==="ZstLiteral"?0:1;}
};

class LoopTarget<T>{constructor(readonly header:BasicBlock,readonly exit:BasicBlock,readonly dest:Place<T>){}}
export abstract class BuilderBase<tcx>{
  private readonly loops:LoopTarget<tcx>[]=[];
  enterLoop(header:BasicBlock,exit:BasicBlock,dest:Place<tcx>){
    this.loops.push(new LoopTarget(header,exit,dest));
  }
  leaveLoop(){this.loops.pop();}
  unreachable(block:BasicBlock,info:SourceInfo){
    this.cfg.terminate(block,info,TerminatorKind.Unreachable<tcx>());
    return BlockAnd.unit(this.cfg.start_new_block());
  }
  exitScope(flow:Extract<ExprKind<tcx>,{tag:"Return"|"Break"|"Continue"}>,block:BasicBlock,info:SourceInfo){
    if(flow.tag==="Return"){
      if(flow.value!==null)block=this.expr_into_dest(Place.from(0),block,flow.value).block;
      this.cfg.terminate(block,info,TerminatorKind.Return<tcx>());
    }else{
      const loop=this.loops.at(-1);
      if(!(loop instanceof LoopTarget))throw SyntaxError("missing loop target");
      if(flow.tag==="Break" && flow.value!==null)block=this.expr_into_dest(loop.dest,block,flow.value).block;
      this.cfg.goto(block,info,flow.tag==="Continue"?loop.header:loop.exit);
    }
    // Keep building the remainder of the block without a predecessor.
    return BlockAnd.unit(this.cfg.start_new_block());
  }
  readonly block_context:number[]=[];
  readonly cfg=new CFG<tcx>();
  readonly local_decls:string[]=[];
  readonly scopes=new Scopes();
  readonly source_scopes:SourceScopeData[]=[];
  source_scope=0;
  readonly var_indices=new Map<number,number>();
  readonly shared_borrows:number[]=[];
  readonly var_debug_info:{name:string,value:Place<tcx>,source_info:SourceInfo,mode:number}[]=[];
  readonly variable_scopes=new Map<number,region.Scope>();
  private moved=new Set<number>();
  readonly diverging:BasicBlock[]=[];
  constructor(readonly thir:Thir<tcx>,readonly check_overflow=true,output="()"){this.local_decls.push(output);}
  abstract expr_into_dest(destination:Place<tcx>,block:BasicBlock,id:ExprId):BlockAnd<void>;
  abstract source_info(span:Span):SourceInfo;
  abstract local_scope():region.Scope|null;
  schedule_drop(span:Span,region_scope:region.Scope,local:number,kind:DropKind){
    this.scopes.schedule_drop(region_scope,local,kind);
  }
  leave_top_scope(block:BasicBlock){
    return this.scopes.leave(this.cfg,block,this.source_info(this.source_scopes[this.source_scope].span));
  }
  var_local_id(id:HirId,for_guard:number){
    if(typeof id!=="object" || id===null)throw TypeError("expected local id");
    const index=this.var_indices.get(id.local_id.index());
    if(index===undefined || for_guard!==0)throw Error("missing MIR binding");
    return index;
  }
  // The compact fmt ABI stores values in the argument tuple. Rust's
  // format_args! borrows each field, which matters to CanConstProp even
  // if a later use is the first borrow of a local.
  record_tuple_borrow(ty:string,field:ExprId){
    if(ty!=="tuple")return;
    let kind=this.thir.exprs.get(field).kind;
    while(kind.tag==="Scope")kind=this.thir.exprs.get(kind.value).kind;
    if(kind.tag==="VarRef")this.shared_borrows.push(this.var_local_id(kind.id,0));
  }
  private enter(region:Region){
    this.scopes.push_scope(region.region_scope,this.source_scope);
    return this.source_scope;
  }
  private exit(region:Region,saved:number){
    this.scopes.pop_scope(region.region_scope);
    this.source_scope=saved;
  }
  // Bun Native reports many-functions at a shared recursive callback.
  // Each MIR operation gets its own call site, sharing enter/exit logic.
  in_scope<T>(region:Region,lint:LintLevel,f:()=>T):T{
    const saved=this.enter(region);
    try{return f();}finally{this.exit(region,saved);}
  }
  in_as_operand_scope<T>(region:Region,lint:LintLevel,f:()=>T):T{
    const saved=this.enter(region);
    try{return f();}finally{this.exit(region,saved);}
  }
  in_as_call_operand_scope<T>(region:Region,lint:LintLevel,f:()=>T):T{
    const saved=this.enter(region);
    try{return f();}finally{this.exit(region,saved);}
  }
  in_place_scope<T>(region:Region,lint:LintLevel,f:()=>T):T{
    const saved=this.enter(region);
    try{return f();}finally{this.exit(region,saved);}
  }
  in_rvalue_scope<T>(region:Region,lint:LintLevel,f:()=>T):T{
    const saved=this.enter(region);
    try{return f();}finally{this.exit(region,saved);}
  }
  in_stmt_scope<T>(region:Region,lint:LintLevel,f:()=>T):T{
    const saved=this.enter(region);
    try{return f();}finally{this.exit(region,saved);}
  }
  in_condition_scope<T>(region:Region,lint:LintLevel,f:()=>T):T{
    const saved=this.enter(region);
    try{return f();}finally{this.exit(region,saved);}
  }
  in_block_scope<T>(region:Region,lint:LintLevel,f:()=>T):T{
    const saved=this.enter(region);
    try{return f();}finally{this.exit(region,saved);}
  }
  in_statement_scope<T>(region:Region,lint:LintLevel,f:()=>T):T{
    const saved=this.enter(region);
    try{return f();}finally{this.exit(region,saved);}
  }
  in_init_scope<T>(region:Region,lint:LintLevel,f:()=>T):T{
    const saved=this.enter(region);
    try{return f();}finally{this.exit(region,saved);}
  }
  in_decl_scope<T>(region:Region,lint:LintLevel,f:()=>T):T{
    const saved=this.enter(region);
    try{return f();}finally{this.exit(region,saved);}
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
    if(kind.tag==="Literal" && kind.lit.node instanceof Scalar){
      const {tag,first}=kind.lit.node;
      if(tag==="ByteStr" && first instanceof ByteSymbol)return {span,user_ty:null,const_:{ty,value:first}};
      if(tag==="Str" && typeof first==="string")return {span,user_ty:null,const_:{ty,value:first}};
      if(tag==="Int" || tag==="Float" || tag==="Bool"){
        const value=(kind.neg?"-":"")+String(first);
        return {span,user_ty:null,const_:{ty,value}};
      }
    }
    if(kind.tag==="ZstLiteral" && kind.user_ty===null)
      return {span,user_ty:null,const_:{ty,value:null}};
    throw SyntaxError("unsupported MIR constant");
  }
  temp(ty:string,span:Span):Place<tcx>{return Place.from(this.local_decls.push(ty)-1);}
  consume_by_copy_or_move(place:Place<tcx>){return Operand.Copy(place);}
  zero_literal(span:Span,ty:string){return Operand.const_from_scalar(ty,0,span);}
  neg_1_literal(span:Span,ty:string){return Operand.const_from_scalar(ty,-1,span);}
  minval_literal(span:Span,ty:string):Operand<tcx>{
    const bits=Number(scalarType(ty).width);
    const value=String(-(1n<<BigInt(bits-1)));
    return Operand.Constant({span,user_ty:null,const_:{ty,value}});
  }
  as_temp(block:BasicBlock,scope:TempLifetime,id:ExprId,mutability:Mutability):BlockAnd<number>{
    const local=this.local_decls.length;this.local_decls.push(this.thir.exprs.get(id).ty);
    const result=this.expr_into_dest(Place.from(local),block,id);
    return new Temp(result.block,local);
  }
  lower_scrutinee(block:BasicBlock,id:ExprId){
    return this.as_temp(block,{temp_lifetime:this.local_scope(),backwards_incompatible:null},id,Mutability.Not);
  }
  place_into_pattern(block:BasicBlock,pat:Pat<tcx>,local:number,set_match_place:boolean){
    if(pat.kind.tag!=="Wild")throw SyntaxError("unsupported MIR pattern");
    return BlockAnd.unit(block);
  }
  functionName="main";
  signatures=new Map<string,import("./scalar").Signature>();
  build(expr:ExprId){
    const span=this.thir.exprs.get(expr).span;
    this.source_scopes.push({span,parent_scope:null,inlined:null,inlined_parent_scope:null,local_data:{lint_root:null}});
    const start=this.cfg.start_new_block();
    const result=this.expr_into_dest(Place.from(0),start,expr);
    const ret=TerminatorKind.Return<tcx>();
    this.cfg.terminate(result.block,this.source_info(this.thir.exprs.get(expr).span),ret);
    return {functionName:this.functionName,signatures:this.signatures,basic_blocks:this.cfg.into_basic_blocks(),local_decls:this.local_decls,var_debug_info:this.var_debug_info,
      source_scopes:this.source_scopes,shared_borrows:this.shared_borrows};
  }
}
class Temp{constructor(public block:number,public value:number){}}
export class Argument<tcx>{
  constructor(readonly node:Operand<tcx>,readonly span:Span){}
}
