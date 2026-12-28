import {signature} from "./lint-handler";
import {verifyEvent} from "./linked-schema";
import {find,same} from "./query-contract";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import type {Directives} from "./use";

// The context receives real HIR values. Type checking, lowering nested
// expressions and the span's hygiene walk stay with their input provider.
export function mirrorInputs(ctx:RecordIndex,d:Directives){
  const s=ctx.scope;
  const imports=new Set(["rustc_hir","rustc_index::Idx","rustc_middle::middle::region","rustc_middle::thir","tracing::debug"]);
  let cx=false;
  for(const u of d.uses){
    const path=u.path.join("::");
    need(!u.vis&&!u.extern&&u.glob===(path==="rustc_middle::thir"),"block imports");
    if(u.local==="ThirBuildCx"&&!cx){
      same(s,path,find(s,u.local));cx=true;
    }else need(imports.delete(path)&&(u.glob||u.local===(path==="rustc_hir"?"hir":u.path.at(-1))),"block import binding");
  }
  need(!imports.size&&cx&&!d.modules.length&&["Some","None","Box"].every(k=>s.prelude(k)),"mirror imports");
  verifyEvent(s,"debug",["?","pattern"]);
  const b=find(s,"ThirBuildCx").owner,h=find(s,"hir::Block").owner,thir=find(s,"Block").owner;
  const region=find(s,"region::Scope").owner,span=find(h,"Span").owner.parent?.();
  same(b,"Thir",find(s,"Thir"));
  same(h,"HirId",find(thir,"HirId"));
  same(thir,"Span",find(h,"Span"));
  same(region,"ScopeData",find(s,"region::ScopeData"));
  signature(find(s,"Idx").owner,"fn new(idx:usize)->Self;");
  signature(b,"thir:Thir<'tcx>,");
  signature(b,"fn pattern_from_hir_with_annotation(&mut self,pat:&'tcx hir::Pat<'tcx>,let_stmt_type:Option<&hir::Ty<'tcx>>,)->Box<Pat<'tcx>>{");
  signature(b.child("expr"),"pub(crate) fn mirror_expr(&mut self,hir_expr:&'tcx hir::Expr<'tcx>)->ExprId{");
  signature(span,"pub fn find_ancestor_inside_same_ctxt(mut self,outer:Span)->Option<Span>{");
  signature(span,"pub fn hi(self)->BytePos{");
  signature(span,"pub fn with_hi(self,hi:BytePos)->Span{");
  signature(h,"pub struct Block<'hir>{pub stmts:&'hir[Stmt<'hir>],pub expr:Option<&'hir Expr<'hir>>,#[stable_hash(ignore)] pub hir_id:HirId,pub rules:BlockCheckMode,pub span:Span,pub targeted_by_break:bool,}");
  signature(h,"pub enum BlockCheckMode{DefaultBlock,UnsafeBlock(UnsafeSource),}");
  signature(h,"pub enum UnsafeSource{CompilerGenerated,UserProvided,}");
  signature(h,"pub enum StmtKind<'hir>{Let(&'hir LetStmt<'hir>),Item(ItemId),Expr(&'hir Expr<'hir>),Semi(&'hir Expr<'hir>),}");
  signature(h,"pub struct Stmt<'hir>{#[stable_hash(ignore)]pub hir_id:HirId,pub kind:StmtKind<'hir>,pub span:Span,}");
  signature(h,"pub pat:&'hir Pat<'hir>,pub ty:Option<&'hir Ty<'hir>>,pub init:Option<&'hir Expr<'hir>>,pub els:Option<&'hir Block<'hir>>,#[stable_hash(ignore)]pub hir_id:HirId,pub span:Span,");
  signature(region,"pub struct Scope{pub local_id:hir::ItemLocalId,pub data:ScopeData,}");
  signature(region,"pub enum ScopeData{Node,");
  signature(region,"Remainder(FirstStatementIndex),");
  thirBlockData(thir);
  const max=(path:string)=>{
    const k=find(s,path);
    need(k.indexType&&k.indexMax,"missing index limit "+path);
    return k.indexMax;
  };
  ctx.provide(s,"api",`import {newtype_index,type HirId} from "@rc2ts/collections";
import type {BlockId,ExprId,StmtId} from "${ctx.relative(thir,"types")}";
export type {BlockId,ExprId,StmtId} from "${ctx.relative(thir,"types")}";
export type Box<T extends [unknown]>=T[number][];
export interface Inputs { expr:object; pat:object; ty:object; pattern:object }
export interface Span{
    hi():number;
    with_hi(end:number):Span;
    find_ancestor_inside_same_ctxt(outer:Span):Span|null;
}
export namespace hir{
    export type ItemLocalId=HirId["local_id"];
    export const BlockCheckMode={DefaultBlock:{tag:"DefaultBlock",source:undefined}} as const;
    export const UnsafeSource={CompilerGenerated:0,UserProvided:1} as const;
    export type UnsafeSource=typeof UnsafeSource[keyof typeof UnsafeSource];
    export type Expr<T extends Inputs>=T["expr"]&{span:Span};
    export interface Block<T extends Inputs>{
        hir_id:HirId; span:Span; targeted_by_break:boolean; stmts:readonly Stmt<T>[]; expr:Expr<T>|null;
        rules:{tag:"DefaultBlock"}|{tag:"UnsafeBlock",source:UnsafeSource};
    }
    export interface LetStmt<T extends Inputs>{
        pat:T["pat"]; ty:T["ty"]|null; init:Expr<T>|null; els:Block<T>|null; hir_id:HirId; span:Span;
    }
    export interface Stmt<T extends Inputs>{
        hir_id:HirId; span:Span; kind:{tag:"Expr"|"Semi";statement:Expr<T>}|{tag:"Item";item:object}|{tag:"Let";local:LetStmt<T>};
    }
}
class Tagged<K extends string,T>{constructor(readonly tag:K,readonly data:T){}}
export namespace region{
    export const FirstStatementIndex=newtype_index<number>(${max("region::FirstStatementIndex")});
    export const ScopeData={Node:new Tagged("Node",undefined),Remainder(data:number){return new Tagged("Remainder",data);}} as const;
    export type Scope={local_id:hir.ItemLocalId;data:typeof ScopeData.Node|ReturnType<typeof ScopeData.Remainder>};
    export function Scope(value:Scope){return value;}
}
export const BlockSafety={
    Safe:{tag:"Safe"},BuiltinUnsafe:{tag:"BuiltinUnsafe"},
    ExplicitUnsafe(data:HirId){return new Tagged("ExplicitUnsafe",data);}
} as const;
export interface Block{
    targeted_by_break:boolean;region_scope:region.Scope;span:Span;stmts:StmtId[];expr:ExprId|null;
    safety_mode:typeof BlockSafety.Safe|typeof BlockSafety.BuiltinUnsafe|ReturnType<typeof BlockSafety.ExplicitUnsafe>;
}
type Let<P>={remainder_scope:region.Scope;init_scope:region.Scope;pattern:P;initializer:ExprId|null;else_block:BlockId|null;hir_id:HirId;span:Span};
export const StmtKind={
    Expr(data:{scope:region.Scope;expr:ExprId}){return {tag:"Expr",Expr:data} as const;},
    Let<P>(data:Let<P>){return {tag:"Let",Let:data} as const;},
};
export type Stmt<T extends Inputs>={kind:ReturnType<typeof StmtKind.Expr>|ReturnType<typeof StmtKind.Let<T["pattern"]>>};
export const BlockIndex=newtype_index<BlockId>(${max("BlockId")});
export const ExprIndex=newtype_index<ExprId>(${max("ExprId")});
export const StmtIndex=newtype_index<StmtId>(${max("StmtId")});
export abstract class Base<T extends Inputs>{
    abstract readonly thir:{blocks:{push(block:Block):BlockId};stmts:{push(stmt:Stmt<T>):StmtId}};
    abstract mirror_expr(expr:hir.Expr<T>):ExprId;
    abstract pattern_from_hir_with_annotation(pat:T["pat"],ty:T["ty"]|null):T["pattern"];
}
export function exhaustive(source:never):never{throw TypeError("unknown unsafe source "+source);}
`);
  return ctx.relative(s,"api");
}

export function thirBlockData(thir:RecordIndex["scope"]){
  signature(thir,"pub enum BlockSafety{Safe,BuiltinUnsafe,ExplicitUnsafe(HirId),}");
  signature(thir,"pub struct Block{pub targeted_by_break:bool,pub region_scope:region::Scope,pub span:Span,pub stmts:Box<[StmtId]>,pub expr:Option<ExprId>,pub safety_mode:BlockSafety,}");
  signature(thir,`pub enum StmtKind<'tcx>{
    Expr{scope:region::Scope,expr:ExprId,},
    Let{remainder_scope:region::Scope,init_scope:region::Scope,pattern:Box<Pat<'tcx>>,initializer:Option<ExprId>,
      else_block:Option<BlockId>,hir_id:HirId,span:Span,},}`);
}
