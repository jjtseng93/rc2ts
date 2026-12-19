import {Local,FnSig,Ty as CheckedTy} from "./typeck";
import {LateContext} from "./lint";
import {formatter} from "./fmt-arguments";
import {Scalar} from "./ast";
import {ByteSymbol} from "./format-bytes";
import type {Expectation,CallArgs,Ty as InferredTy} from "./typeck";
import {TypeLimits} from "../output/rustc_lint/src/types.partial";
import {FnCtxt} from "../output/rustc_hir_typeck/src/fallback.partial";
import {Signature} from "./scalar";
import type {LoweredFunction} from "./driver";
import type {Expr,Block} from "./lowering-hir";
import {Definition} from "./lowering";
import type {Res} from "./hir";
import type {HirId} from "./lowering-hir";
import type {LocalDefId} from "./hir-id";
export * as hir from "./lowering-hir";
import {region} from "./thir";
export {region,type Ty,type Box,type HirId,ty,type CanonicalUserTypeAnnotation,BinOp,UnOp,AssignOp} from "./thir";
export {Span} from "./parse-compat";
export {BindingPat} from "./hir";
export {arms,None} from "./compat";
export type {LocalDefId} from "./hir-id";
export {Definition,Binding} from "./lowering";
export type {Res} from "./hir";
export type {Option,bool} from "./compat";
export * from "../output/rustc_middle/src/thir.partial";

class BranchState {
  readonly before:boolean;
  left=false;
  constructor(readonly local:Local){this.before=local.initialized;}
}
class LoopType {
  exits=false;
  constructor(readonly ty:CheckedTy,readonly conditional:boolean,readonly label:HirId){}
}
export class TypeckResults extends FnCtxt {
  private readonly labels=new Map<number,HirId>();
  isFlow(name:string){return name.startsWith("$") && name!=="$unreachable";}
  control(id:HirId,name:string,args:readonly ExprId[]):Kind<unknown>{
    const target=this.labels.get(id.local_id.index())??id;
    const label=region.Scope({local_id:target.local_id,data:region.ScopeData.Node});
    switch(name){
      case "$if":return expression("If" as const,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,label,args[0],args[1],args[2]??null);
      case "$while":case "$loop":return expression("Loop" as const,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,args[0]);
      case "$return":return expression("Return" as const,null,args[0]??null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null);
      case "$continue":return expression("Continue" as const,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,label);
      case "$break":return expression("Break" as const,null,args[0]??null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,label);
      default:throw SyntaxError("unknown flow "+name);
    }
  }
  private readonly loops:LoopType[]=[];
  private readonly diverges=new Set<number>();
  private snapshot(){
    const state:BranchState[]=[];
    for(const local of this.locals.values()){
      if(!(local instanceof Local))throw TypeError();
      state.push(new BranchState(local));
    }
    return state;
  }
  private restore(state:BranchState[]){
    for(const v of state){
      v.left=v.local.initialized;
      v.local.initialized=v.before;
    }
  }
  check_expr_block(blk:Block<unknown>,expected:Expectation):CheckedTy{
    if(!blk.expr && blk.stmts.length){
      for(const stmt of blk.stmts)this.check_stmt(stmt);
      const k=blk.stmts[blk.stmts.length-1].kind;
      const diverges=(k.tag==="Semi" || k.tag==="Expr") && this.diverges.has(k.statement.hir_id.local_id.index());
      const ty=diverges?expected.to_option(this)??this.tcx.types.unit:this.tcx.types.unit;
      if(diverges)this.diverges.add(blk.hir_id.local_id.index());
      this.write_ty(blk.hir_id,ty);
      return ty;
    }
    const ty=super.check_expr_block(blk,expected);
    if(blk.expr && this.diverges.has(blk.expr.hir_id.local_id.index()))this.diverges.add(blk.hir_id.local_id.index());
    return ty;
  }
  check_expr_call(call:Expr<unknown>,callee:Expr<unknown>,args:readonly Expr<unknown>[],expected:Expectation):CheckedTy{
    const k=callee.kind;
    const res=k.tag==="Path" && k.path.tag==="Resolved"?k.path.resolved.res:null;
    if(!(res instanceof Definition) || !res.id.startsWith("$"))return super.check_expr_call(call,callee,args,expected);
    this.check_expr(callee);
    const id=res.id,unit=this.tcx.types.unit;
    if(id==="$if"){
      this.check_expr_has_type_or_error(args[0],this.tcx.types.bool);
      const state=this.snapshot();
      const ty=args.length===2?unit:expected.coercion_target_type(this,call.span);
      this.check_expr_has_type_or_error(args[1],ty);
      const a=this.diverges.has(args[1].hir_id.local_id.index());
      this.restore(state);
      if(args.length===3)this.check_expr_has_type_or_error(args[2],ty);
      const b=args.length===3 && this.diverges.has(args[2].hir_id.local_id.index());
      if(a && b){
        this.diverges.add(call.hir_id.local_id.index());
        if(ty.is_ty_var())ty.unify(call.span,unit);
      }
      for(const v of state)v.local.initialized=(a || v.left) && (b || v.local.initialized);
      return ty;
    }
    if(id==="$while" || id==="$loop"){
      const conditional=id==="$while";
      const state=this.snapshot();
      const ty=conditional?unit:expected.coercion_target_type(this,call.span);
      const frame=new LoopType(ty,conditional,call.hir_id);
      this.loops.push(frame);
      this.check_expr_has_type_or_error(args[0],unit);
      this.loops.pop();
      this.restore(state);
      if(!conditional && !frame.exits){
        this.diverges.add(call.hir_id.local_id.index());
        if(ty.is_ty_var())ty.unify(call.span,unit);
      }
      return ty;
    }
    if(id==="$break" || id==="$continue"){
      const frame=this.loops.at(-1);
      if(!(frame instanceof LoopType))throw SyntaxError("E0268: "+id.slice(1)+" outside of a loop");
      this.labels.set(call.hir_id.local_id.index(),frame.label);
      if(id==="$break"){
        frame.exits=true;
        if(args.length && frame.conditional)throw SyntaxError("E0571: break with value from while");
        if(args.length)this.check_expr_has_type_or_error(args[0],frame.ty);
        else this.demand_suptype(call.span,frame.ty,unit);
      }
    }else if(id==="$return"){
      const output=new CheckedTy(this.signature.output);
      if(args.length)this.check_expr_has_type_or_error(args[0],output);
      else this.demand_suptype(call.span,output,unit);
    }else if(id!=="$unreachable")throw SyntaxError("unknown control expression");
    this.diverges.add(call.hir_id.local_id.index());
    return expected.to_option(this)??unit;
  }
  // Preserve HIR preorder for TypeLimits. Check the final type of a literal
  // only after the uses of its binding and numeric fallback are known.
  private readonly lintNodes:Expr<unknown>[]=[];
  check_expr_with_expectation_and_args(expr:Expr<unknown>,expected:Expectation,args:CallArgs|null):InferredTy{
    const tag=expr.kind.tag;
    if(tag==="Lit" || tag==="Unary" || tag==="Binary" || tag==="Call")this.lintNodes.push(expr);
    const ty=super.check_expr_with_expectation_and_args(expr,expected,args);
    if(expr.kind.tag==="Block" && this.diverges.has(expr.kind.block.hir_id.local_id.index()))this.diverges.add(expr.hir_id.local_id.index());
    return ty;
  }
  private check_format_args(expr:Expr<unknown>){
    const k=expr.kind;
    if(k.tag!=="Call" || this.expr_ty(k.callee)!=="core::fmt::Arguments::new")return;
    const template=k.args[0]?.kind,values=k.args[1]?.kind;
    if(template?.tag!=="Lit" || !(template.literal.node instanceof Scalar) ||
       template.literal.node.tag!=="ByteStr" || values?.tag!=="Tup")
      throw TypeError("expected a format template and its arguments");
    const data=template.literal.node.first;
    if(!(data instanceof ByteSymbol))throw TypeError("expected a format template");
    for(const arg of data.arguments_){
      const value=values.tuple.at(Number(arg.index));
      if(!value)throw RangeError("missing formatting argument");
      formatter(this.expr_ty(value),arg.ty,arg.span?.lo??value.span.lo);
    }
  }
  check_limits(){
    const pass=TypeLimits.new(),cx=new LateContext(this);
    for(const e of this.lintNodes){
      if(e.kind.tag==="Call"){
        this.check_format_args(e);
        continue;
      }
      TypeLimits.check_expr(pass,cx,e);
      if(e.kind.tag==="Lit")TypeLimits.check_lit(pass,cx,e.hir_id,e.kind.literal,false);
    }
    this.lintNodes.length=0;
  }
  signature=new Signature([],"()");
  liberated_fn_sigs(){return this.signature;}
}

export class TyCtxt<tcx>{
  constructor(private readonly fn:LoweredFunction){}
  hir_body_owned_by(def:LocalDefId){
    if(this.fn.id.hir_id.owner.def_id.local_def_index!==def.local_def_index)throw Error("body owner");
    return this.fn.body;
  }
  typeck(def:LocalDefId){
    const body=this.hir_body_owned_by(def);
    const results=new TypeckResults();
    if(this.fn.signatures){
      for(const [id,sig] of this.fn.signatures){
        if(!(sig instanceof Signature))throw TypeError();
        const inputs:CheckedTy[]=[];
        for(const t of sig.inputs)inputs.push(new CheckedTy(t));
        results.tcx.functions.set(id,new FnSig(inputs,new CheckedTy(sig.output)));
      }
      const own=this.fn.signatures.get("crate::"+this.fn.name);
      if(!(own instanceof Signature))throw TypeError();
      results.signature=own;
    }
    const inputs=results.signature.inputs;
    let index=0;
    for(const param of body.params){
      results.check_pat_top(param.pat,new CheckedTy(inputs[index++]),null,null,null);
    }
    results.check_expr_has_type_or_error(body.value,new CheckedTy(results.signature.output));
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
  abstract pattern_from_hir_with_annotation(pat:import("./lowering-hir").Pat<tcx>,ty:import("./lowering-hir").Ty<tcx>|null):import("../output/rustc_middle/src/thir.partial").Pat<tcx>;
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
import type {ExprKind as Kind, StmtKind as Statement,PatExtra as Extra} from "../output/rustc_middle/src/thir.partial";
export type LocalVarId=HirId;
export function LocalVarId(id:HirId){return id;}
export type PatExtra<tcx>=Extra<tcx>;
export const PatExtra={
  default<tcx>():Extra<tcx>{return {expanded_const:null,expanded_const_value:null,ascriptions:[]};}
};
export type StmtKind<tcx>=Statement<tcx>;
type StmtData<T extends Statement<unknown>["tag"]>=Omit<Extract<Statement<unknown>,{tag:T}>,"tag">;
export const StmtKind={
  Expr({scope,expr}:StmtData<"Expr">){
    return {tag:"Expr" as const,scope,expr,remainder_scope:null,init_scope:null,pattern:null,initializer:null,else_block:null,hir_id:null,span:null};
  },
  Let({remainder_scope,init_scope,pattern,initializer,else_block,hir_id,span}:StmtData<"Let">){
    return {tag:"Let" as const,scope:null,expr:null,remainder_scope,init_scope,pattern,initializer,else_block,hir_id,span};
  }
};

export type ExprKind<tcx>=Kind<tcx>;
type ExprData<T extends Kind<unknown>["tag"]>=Omit<Extract<Kind<unknown>,{tag:T}>,"tag">;
// Use the same payload positions across all active variants for native inference.
function expression<Tag,A,B,C,D,E,F,G,H,I,J,K,L,M,N,O,P,Q,R,S=null,T=null,U=null,V=null,W=null,X=null>(
  tag:Tag,region_scope:A,value:B,hir_id:C,ty:D,fun:E,args:F,from_hir_call:G,fn_span:H,block:I,lit:J,neg:K,user_ty:L,id:M,op:N,lhs:O,rhs:P,arg:Q,fields:R,
  if_then_scope?:S,cond?:T,then?:U,else_opt?:V,body?:W,label?:X
){
  return {tag,region_scope,value,hir_id,ty,fun,args,from_hir_call,fn_span,block,lit,neg,user_ty,id,op,lhs,rhs,arg,fields,if_then_scope:if_then_scope!,cond:cond!,then:then!,else_opt:else_opt!,body:body!,label:label!};
}
export const ExprKind={
  Scope({region_scope,value,hir_id}:ExprData<"Scope">){
    return expression("Scope" as const,region_scope,value,hir_id,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null);
  },
  Call({ty,fun,args,from_hir_call,fn_span}:ExprData<"Call">){
    return expression("Call" as const,null,null,null,ty,fun,args,from_hir_call,fn_span,null,null,null,null,null,null,null,null,null,null);
  },
  Block({block}:ExprData<"Block">){
    return expression("Block" as const,null,null,null,null,null,null,null,null,block,null,null,null,null,null,null,null,null,null);
  },
  Literal({lit,neg}:ExprData<"Literal">){
    return expression("Literal" as const,null,null,null,null,null,null,null,null,null,lit,neg,null,null,null,null,null,null,null);
  },
  ZstLiteral({user_ty}:ExprData<"ZstLiteral">){
    return expression("ZstLiteral" as const,null,null,null,null,null,null,null,null,null,null,null,user_ty,null,null,null,null,null,null);
  },
  VarRef({id}:ExprData<"VarRef">){
    return expression("VarRef" as const,null,null,null,null,null,null,null,null,null,null,null,null,id,null,null,null,null,null);
  },
  Binary({op,lhs,rhs}:ExprData<"Binary">){
    return expression("Binary" as const,null,null,null,null,null,null,null,null,null,null,null,null,null,op,lhs,rhs,null,null);
  },
  LogicalOp({op,lhs,rhs}:ExprData<"LogicalOp">){
    return expression("LogicalOp" as const,null,null,null,null,null,null,null,null,null,null,null,null,null,op,lhs,rhs,null,null);
  },
  Unary({op,arg}:ExprData<"Unary">){
    return expression("Unary" as const,null,null,null,null,null,null,null,null,null,null,null,null,null,op,null,null,arg,null);
  },
  Assign({lhs,rhs}:ExprData<"Assign">){
    return expression("Assign" as const,null,null,null,null,null,null,null,null,null,null,null,null,null,null,lhs,rhs,null,null);
  },
  AssignOp({op,lhs,rhs}:ExprData<"AssignOp">){
    return expression("AssignOp" as const,null,null,null,null,null,null,null,null,null,null,null,null,null,op,lhs,rhs,null,null);
  },
  Tuple({fields}:ExprData<"Tuple">){
    return expression("Tuple" as const,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,fields);
  },
};

type BindingFields<T>=Extract<import("../output/rustc_middle/src/thir.partial").PatKind<T>,{tag:"Binding"}>;
export class PatBinding<T> {
  readonly tag="Binding";
  readonly mode;readonly name;readonly var;readonly ty;
  readonly subpattern;readonly is_primary;readonly is_shorthand;
  constructor(k:Omit<BindingFields<T>,"tag">){
    this.mode=k.mode;this.name=k.name;this.var=k.var;this.ty=k.ty;
    this.subpattern=k.subpattern;this.is_primary=k.is_primary;this.is_shorthand=k.is_shorthand;
  }
}
