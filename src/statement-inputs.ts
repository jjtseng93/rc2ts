import {signature} from "./lint-handler";
import {verifyEvent} from "./linked-schema";
import {find,same} from "./query-contract";
import type {RecordIndex} from "./record-index";
import type {Captures} from "./choice-head";
import {need} from "./traversal-model";
import type {Directives} from "./use";

export function statementInputs(ctx:RecordIndex,d:Directives,a:Captures){
  const s=ctx.scope;
  const names=new Set(["region","TempLifetime","Builder","BlockAnd","BlockAndExtension","LintLevel","BreakableTarget","BlockFrame","Spanned"]);
  const globs=new Set(["rustc_middle::mir","rustc_middle::thir"]),macros=new Set(["tracing::debug","rustc_span::span_bug"]);
  for(const u of d.uses){
    const path=u.path.join("::");
    need(!u.vis&&!u.extern,"builder extension import");
    if(u.glob)need(globs.delete(path),"IR glob");
    else if(!macros.delete(path)){
      need(names.delete(u.local)&&u.local===u.path.at(-1),"statement import "+path);
      if(u.local==="region")need(path==="rustc_middle::middle::region","region path");
      else same(s,path,find(s,u.local));
    }else need(u.local===u.path.at(-1),"debug or span import");
  }
  need(!names.size&&!globs.size&&!macros.size&&!d.modules.length&&
    ["Box","Some","None","assert"].every(k=>s.prelude(k)),"statement bindings");
  const bug=s.macro(["span_bug"])?.owner;
  need(bug?.id==="rustc_span::macros","span bug binding");
  signature(bug,`pub macro span_bug($span:expr,$($arg:tt)+){
    $crate::macros::bug_impl(Some($span),std::format_args!($($arg)+),Location::caller())}`);
  for(const fmt of [a.fmt_assign,a.fmt_op])verifyEvent(s,"debug",[fmt[0],",",a.expr[0]]);
  verifyEvent(s,"debug",[a.fmt_tail[0],",","fn_span"]);
  const b=find(s,"Builder").owner,scope=find(s,"LintLevel").owner;
  const expr=b.child("expr"),operand=expr?.child("as_operand"),temp=expr?.child("as_temp"),cfg=b.child("cfg");
  need(operand&&temp&&cfg&&ctx.load(operand)?.includes("as_local_call_operand(")&&
    ctx.load(temp)?.includes("public as_temp(")&&ctx.load(cfg)?.includes("goto_with_hints("),"statement providers");
  for(const k of ["ExprKind","Builder","BlockAnd","BlockAndExtension","LintLevel","TempLifetime","Mutability","StatementKind"])
    same(temp,k,find(s,k));
  same(temp,"Scope",find(s,"region::Scope"));
  same(b,"BlockFrame",find(s,"BlockFrame"));
  same(scope,"BreakableTarget",find(s,"BreakableTarget"));
  signature(find(s,"Spanned").owner,"pub struct Spanned<T>{pub node:T,pub span:Span,}");
  signature(scope,"pub(crate) enum BreakableTarget{Continue(region::Scope),Break(region::Scope),Return,}");
  signature(scope,"pub(crate) fn break_scope(&mut self,mut block:BasicBlock,value:Option<ExprId>,target:BreakableTarget,source_info:SourceInfo,)->BlockAnd<()>{");
  signature(scope,"pub(crate) fn break_const_continuable_scope(&mut self,mut block:BasicBlock,value:ExprId,scope:region::Scope,source_info:SourceInfo,)->BlockAnd<()>{");
  signature(scope,"pub(crate) fn break_for_tail_call(&mut self,mut block:BasicBlock,args:&[Spanned<Operand<'tcx>>],source_info:SourceInfo,)->BlockAnd<()>{");
  signature(scope,"pub(crate) fn record_operands_moved(&mut self,operands:&[Spanned<Operand<'tcx>>]){");
  signature(scope,"pub(crate) fn build_drop_and_replace(&mut self,block:BasicBlock,span:Span,place:Place<'tcx>,value:Rvalue<'tcx>,)->BlockAnd<()>{");
  signature(expr?.child("as_rvalue"),"pub(crate) fn as_local_rvalue(&mut self,block:BasicBlock,expr_id:ExprId,)->BlockAnd<Rvalue<'tcx>>{");
  signature(expr?.child("as_rvalue"),"pub(crate) fn build_binary_op(&mut self,mut block:BasicBlock,op:BinOp,span:Span,ty:Ty<'tcx>,lhs:Operand<'tcx>,rhs:Operand<'tcx>,)->BlockAnd<Rvalue<'tcx>>{");
  signature(expr?.child("as_place"),"pub(crate) fn as_place(&mut self,mut block:BasicBlock,expr_id:ExprId,)->BlockAnd<Place<'tcx>>{");
  need(s.macro(["unpack"])?.owner===b,"unpack binding");
  signature(b,"macro_rules! unpack{($x:ident = $c:expr)=>{{let BlockAnd(b,v)=$c;$x=b;v}};}");
  signature(b,"fn unit(self)->BlockAnd<()>{BlockAnd(self,())}");
  signature(b,"fn push(&mut self,bf:BlockFrame){");
  signature(b,"fn pop(&mut self)->Option<BlockFrame>{");
  signature(b,"TailExpr{info:BlockTailInfo},SubExpr,");
  const syntax=find(s,"Operand").owner;
  signature(syntax,"Copy(Place<'tcx>),");
  signature(syntax,"TailCall{func:Operand<'tcx>,args:Box<[Spanned<Operand<'tcx>>]>,fn_span:Span,},");
  // The conversion table comes from the MIR syntax fragment.
  const operators=["Add","Sub","Mul","Div","Rem","BitXor","BitAnd","BitOr","Shl","Shr"];
  signature(syntax,"impl From<AssignOp> for BinOp{fn from(op:AssignOp)->BinOp{match op{"+
    operators.map(op=>"AssignOp::"+op+"Assign=>BinOp::"+op+",").join("")+"}}}");
  ctx.provide(s,"api",`import {Builder} from "${ctx.relative(temp)}";
import type {BasicBlock,ExprId,Expr} from "${ctx.relative(temp,"api")}";
import type {BlockAnd,Place,Rvalue,BinOp,SourceInfo} from "@rc2ts/mir";
import type {CFG} from "${ctx.relative(cfg)}";
import type {Scope,Operand as Arg, LintLevel} from "${ctx.relative(operand,"api")}";
import type {BlockTailInfo as TailInfo} from "${ctx.relative(temp,"api")}";
export {type TempLifetime,type BasicBlock,type ExprId,ExprKind,Mutability,LintLevel,assert} from "${ctx.relative(temp,"api")}";
export {BlockAnd,from_assign_op} from "@rc2ts/mir";
type Kind<T> = Expr<T>["kind"];
type Label<T> = Extract<Kind<T>,{tag:"Continue"}>["label"];
type FnSpan<T> = Extract<Kind<T>,{tag:"Call"}>["fn_span"];
type Span=SourceInfo["span"];
type Call<T>={func:Arg<T>;args:Spanned<Arg<T>>[];fn_span:FnSpan<T>};
export type TailCall<T>={tag:"TailCall"}&Call<T>;
export const TerminatorKind={TailCall<T>({func,args,fn_span}:Call<T>):TailCall<T>{return {tag:"TailCall",func,args,fn_span};}};
export interface Spanned<T>{node:T;span:Span}
export function Spanned<T>(x:Spanned<T>){return x;}
export function BlockTailInfo(info:TailInfo){return info;}
export const BlockFrame={
    SubExpr:{tag:"SubExpr",info:undefined,ignores_expr_result:undefined},
    TailExpr({info}:{info:TailInfo}){return {tag:"TailExpr",info,ignores_expr_result:undefined} as const;}
} as const;
export type Frame=typeof BlockFrame.SubExpr|ReturnType<typeof BlockFrame.TailExpr>;
export const BreakableTarget={
    Return:{tag:"Return"},
    Continue<T>(data:Label<T>){return {tag:"Continue",data} as const;},
    Break<T>(data:Label<T>){return {tag:"Break",data} as const;},
} as const;
export type Target<T>=typeof BreakableTarget.Return|{tag:"Continue"|"Break",data:Label<T>};
export const Operand={Copy<T>(data:Place<T>){return {tag:"Copy",data} as const;}};
export namespace region{export type Scope=import("${ctx.relative(operand,"api")}").Scope}
export abstract class BuilderState<T> extends Builder<T>{
    abstract readonly cfg:CFG<T,TailCall<T>>;
    abstract readonly block_context:{currently_in_block_tail():TailInfo|null;push(frame:Frame):void;pop():void};
    abstract in_scope<R extends number|Arg<T>|void>(region:[Scope,SourceInfo], lint:LintLevel, fn:(self:this)=>BlockAnd<R>): BlockAnd<R>;
    abstract as_local_rvalue(block:number,id:ExprId):BlockAnd<Rvalue<T>>;
    abstract as_place(block:number,id:ExprId):BlockAnd<Place<T>>;
    abstract build_drop_and_replace(block:number,span:Span,place:Place<T>,value:Rvalue<T>):BlockAnd<void>;
    abstract build_binary_op(block:number,op:BinOp,span:Span,ty:Expr<T>["ty"],lhs:ReturnType<typeof Operand.Copy<T>>,rhs:Arg<T>):BlockAnd<Rvalue<T>>;
    abstract break_scope(block:number,value:ExprId|null,target:Target<T>,source:SourceInfo):BlockAnd<void>;
    abstract break_const_continuable_scope(block:number,value:ExprId,label:Label<T>,source:SourceInfo):BlockAnd<void>;
    abstract record_operands_moved(args:readonly Spanned<Arg<T>>[]):void;
    abstract break_for_tail_call(block:number,args:readonly Spanned<Arg<T>>[],source:SourceInfo):BlockAnd<void>;
}
`);
  return ctx.relative(s,"api");
}
