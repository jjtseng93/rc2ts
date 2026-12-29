import {definition} from "./expansion-bridge";
import {featureSymbol,languageTable} from "./feature-issues";
import {signature} from "./lint-handler";
import {variants} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {need} from "./traversal-model";

// Data read by this impl, and methods owned by adjacent modules. Do not
// manufacture HIR ids, item refs, spans or feature state for the caller.
export function blockInputs(ctx:RecordIndex,gate:string,symbol:string){
  const s=ctx.scope,root=definition(s,"LoweringContext","struct","rustc_ast_lowering");
  const ast=definition(s,"Stmt","struct","rustc_ast::ast");
  const hir=definition(s,"hir::Stmt","struct","rustc_hir::hir");
  for(const [name,kind] of [["Local","struct"],["Block","struct"],["StmtKind","enum"],["LocalKind","enum"],["BlockCheckMode","enum"]]){
    definition(s,name,kind,ast.id);
  }
  definition(s,"ImplTraitPosition","enum",root.id);
  definition(s,"ImplTraitContext","enum",root.id);
  const vec=s.find(["SmallVec"]);
  need(vec?.external==="smallvec::SmallVec"||vec?.name==="SmallVec"&&vec.owner.id==="smallvec"&&vec.kind==="struct"&&!vec.owner.local,"smallvec storage");
  signature(ast,"pub struct Expr{pub id:NodeId,pub kind:ExprKind,pub span:Span,");
  signature(ast,"pub struct Block{pub stmts:ThinVec<Stmt>,pub id:NodeId,pub rules:BlockCheckMode,pub span:Span,}");
  signature(ast,"pub struct Stmt{pub id:NodeId,pub kind:StmtKind,pub span:Span,}");
  signature(ast,"pub enum StmtKind{Let(Box<Local>),Item(Box<Item>),Expr(Box<Expr>),Semi(Box<Expr>),Empty,MacCall(Box<MacCallStmt>),}");
  signature(ast,"pub enum BlockCheckMode{Default,Unsafe(UnsafeSource),}");
  signature(ast,"pub enum UnsafeSource{CompilerGenerated,UserProvided,}");
  signature(ast,"pub struct Local{pub id:NodeId,pub super_:Option<Span>,pub pat:Box<Pat>,pub ty:Option<Box<Ty>>,pub kind:LocalKind,pub span:Span,pub colon_sp:Option<Span>,pub attrs:AttrVec,pub tokens:Option<LazyTokenStream>,}");
  signature(ast,"pub enum LocalKind{Decl,Init(Box<Expr>),InitElse(Box<Expr>,Box<Block>),}");
  signature(ast,"impl LocalKind{pub fn init(&self)->Option<&Expr>{match self{Self::Decl=>None,Self::Init(i)|Self::InitElse(i,_)=>Some(i),}}");
  signature(hir,"pub struct Block<'hir>{pub stmts:&'hir [Stmt<'hir>],pub expr:Option<&'hir Expr<'hir>>,#[stable_hash(ignore)]pub hir_id:HirId,pub rules:BlockCheckMode,pub span:Span,pub targeted_by_break:bool,}");
  signature(hir,"pub struct Stmt<'hir>{#[stable_hash(ignore)]pub hir_id:HirId,pub kind:StmtKind<'hir>,pub span:Span,}");
  signature(hir,"pub enum StmtKind<'hir>{Let(&'hir LetStmt<'hir>),Item(ItemId),Expr(&'hir Expr<'hir>),Semi(&'hir Expr<'hir>),}");
  signature(hir,"pub struct LetStmt<'hir>{pub super_:Option<Span>,pub pat:&'hir Pat<'hir>,pub ty:Option<&'hir Ty<'hir>>,pub init:Option<&'hir Expr<'hir>>,pub els:Option<&'hir Block<'hir>>,#[stable_hash(ignore)]pub hir_id:HirId,pub span:Span,pub source:LocalSource,}");
  signature(hir,"pub enum LocalSource{Normal,AsyncFn,AwaitDesugar,AssignDesugar,Contract,}");
  signature(hir,"pub struct Expr<'hir>{#[stable_hash(ignore)]pub hir_id:HirId,pub kind:ExprKind<'hir>,pub span:Span,");
  signature(hir,"pub struct ItemId{pub owner_id:OwnerId,}");
  signature(hir,"pub enum BlockCheckMode{DefaultBlock,UnsafeBlock(UnsafeSource),}");
  signature(hir,"pub enum UnsafeSource{CompilerGenerated,UserProvided,}");
  signature(root,"struct LoweringContext<'a,'hir>{tcx:TyCtxt<'hir>,");
  signature(root,"arena:&'hir hir::Arena<'hir>,");
  signature(root,"fn lower_node_id(&mut self,ast_node_id:NodeId)->HirId");
  signature(root,"fn lower_span(&self,span:Span)->Span");
  signature(root,"fn lower_attrs(&mut self,id:HirId,attrs:&[Attribute],target_span:Span,ast_target:AstTarget<'_>,)->&'hir[rustc_attr_ir::Attribute]");
  signature(root,"fn alias_attrs(&mut self,id:HirId,target_id:HirId)");
  signature(root,"fn lower_ty_alloc(&mut self,t:&Ty,itctx:ImplTraitContext)->&'hir hir::Ty<'hir>");
  signature(root,"fn lower_unsafe_source(&self,u:UnsafeSource)->hir::UnsafeSource");
  signature(root.child("expr"),"pub(super) fn lower_expr(&mut self,e:&Expr)->&'hir hir::Expr<'hir>");
  signature(root.child("item"),"pub(super) fn lower_item_ref(&mut self,i:&Item)->hir::ItemId");
  signature(root.child("pat"),"pub(crate) fn lower_pat(&mut self,pattern:&Pat)->&'hir hir::Pat<'hir>");
  const tcx=definition(root,"TyCtxt","struct","rustc_middle::ty::context");
  signature(tcx,"pub fn features(self)->&'tcx rustc_feature::Features{");
  const state=definition(tcx,"rustc_feature::Features","struct","rustc_feature::unstable");
  const feature=languageTable(state).names.get(gate);
  const features=ctx.load(state);
  need(feature!==undefined&&features?.includes("export {predicates as FeatureMethods}")&&features.includes('", "'+feature+'",'),"feature method "+gate);
  const target=definition(s,"AstTarget","enum","rustc_attr_ir::target");
  function ordinal(owner:RecordScope,name:string,id:string,...args:string[]){
    const row=owner.source().items.get(name)?.row;
    need(row,"enum "+name);
    const entries=variants(row.slice(row.indexOf("{")+1,-1)),entry=entries.get(id);
    need(entry&&!entry.fields&&(entry.tuple??[]).map(t=>t.join("")).join(",")===args.join(","),"enum input "+id);
    return [...entries.keys()].indexOf(id);
  }
  const variable=ordinal(root,"ImplTraitPosition","Variable");
  const binding=ordinal(root,"ImplTraitContext","InBinding");
  const gated=ordinal(root,"ImplTraitContext","FeatureGated","ImplTraitPosition","Symbol");
  const stmt=ordinal(target,"AstTarget","Statement","&'aStmt");
  const value=featureSymbol(s,symbol);
  return ctx.provide(s,"api",`import type {Features} from "${ctx.relative(state)}"
export {FeatureMethods} from "${ctx.relative(state)}"
import type {Bounds as Span} from "@rc2ts/host"
import type {Option} from "@rc2ts/compat"
export {type Option,Some,None,type bool} from "@rc2ts/compat"
export type {Span}
export type SmallVec<T>=T[]
export const sym={${symbol}:${JSON.stringify(value)}} as const
export enum StmtKind{Let,Item,Expr,Semi,Empty,MacCall}
export enum LocalKind{Decl,Init,InitElse}
export enum UnsafeSource{CompilerGenerated,UserProvided}
export enum BlockCheckMode{Default,Unsafe}
export enum ImplTraitPosition{Variable=${variable}}
export type ImplTraitContext={tag:${binding};position:undefined;symbol:undefined}|{tag:${gated};position:ImplTraitPosition;symbol:string}
export const ImplTraitContext={
    InBinding:{tag:${binding},position:undefined,symbol:undefined} as const,
    FeatureGated(position:ImplTraitPosition,symbol:string):ImplTraitContext{return {tag:${gated},position,symbol}}
}
export type AstTarget={tag:${stmt};stmt:Stmt}
export const AstTarget={Statement(stmt:Stmt):AstTarget{return {tag:${stmt},stmt}}}
export interface Block{stmts:readonly Stmt[];id:number;rules:Rules;span:Span}
export type Rules={tag:BlockCheckMode.Default;field?:never}|{tag:BlockCheckMode.Unsafe;field:UnsafeSource}
// Separate slots preserve the concrete local, item and expression types in mixed blocks.
export const Statement={
    Let(local:Local){return {tag:StmtKind.Let,local,it:null,expr:null,mac:null} as const},
    Item(it:Item){return {tag:StmtKind.Item,local:null,it,expr:null,mac:null} as const},
    Expr(expr:Expr){return {tag:StmtKind.Expr,local:null,it:null,expr,mac:null} as const},
    Semi(expr:Expr){return {tag:StmtKind.Semi,local:null,it:null,expr,mac:null} as const},
    Empty(){return {tag:StmtKind.Empty,local:null,it:null,expr:null,mac:null} as const},
    MacCall(mac:MacCallStmt){return {tag:StmtKind.MacCall,local:null,it:null,expr:null,mac} as const}
}
export interface Stmt{id:number;span:Span;kind:ReturnType<typeof Statement[keyof typeof Statement]>}
export interface Local{id:number;span:Span;super_:Option<Span>;pat:Pat;ty:Option<Ty>;attrs:readonly Attribute[];kind:
    {tag:LocalKind.Decl;init():null}|{tag:LocalKind.Init;init():Expr}|{tag:LocalKind.InitElse;init():Expr;otherwise:Block}}
declare const type:unique symbol
type Input<Name extends string>={readonly [type]:Name}
export type Item=Input<"Item">
export type Expr=Input<"Expr">&{span:Span}
export type Ty=Input<"Ty">
export type Pat=Input<"Pat">
export type Attribute=Input<"Attribute">
export type MacCallStmt=Input<"MacCallStmt">
export namespace hir{
    export type HirId={owner:{def_id:{local_def_index:number}};local_id:{index():number}}
    export type ItemId={owner_id:HirId["owner"]}
    export type Expr<H>={hir_id:HirId;span:Span;readonly [type]:["Expr",H]}
    export type Ty<H>={readonly [type]:["Ty",H]}
    export type Pat<H>={readonly [type]:["Pat",H]}
    export const LocalSource={Normal:0,Contract:4} as const
    export type LocalSource=typeof LocalSource[keyof typeof LocalSource]
    export const UnsafeSource={CompilerGenerated:0,UserProvided:1} as const
    export type UnsafeSource=typeof UnsafeSource[keyof typeof UnsafeSource]
    export type BlockCheckMode={tag:0}|{tag:1;u:UnsafeSource}
    export const BlockCheckMode={
        DefaultBlock:{tag:0} as const,
        UnsafeBlock(u:UnsafeSource):BlockCheckMode{return {tag:1,u}}
    }
    export interface LetStmt<H>{hir_id:HirId;super_:Option<Span>;ty:Option<Ty<H>>;pat:Pat<H>;init:Option<Expr<H>>;els:Option<Block<H>>;span:Span;source:LocalSource}
    export type StmtKind<H>=
        {tag:0;local:LetStmt<H>;item_id:null;expr:null}|{tag:1;local:null;item_id:ItemId;expr:null}|
        {tag:2|3;local:null;item_id:null;expr:Expr<H>}
    export const StmtKind={
        Let<H>(local:LetStmt<H>):StmtKind<H>{return {tag:0,local,item_id:null,expr:null}},
        Item(item_id:ItemId):StmtKind<never>{return {tag:1,local:null,item_id,expr:null}},
        Expr<H>(expr:Expr<H>):StmtKind<H>{return {tag:2,local:null,item_id:null,expr}},
        Semi<H>(expr:Expr<H>):StmtKind<H>{return {tag:3,local:null,item_id:null,expr}}
    }
    export class Stmt<H>{constructor(readonly hir_id:HirId, readonly kind:StmtKind<H>, readonly span:Span){}}
    export interface Block<H>{hir_id:HirId;stmts:readonly Stmt<H>[];expr:Option<Expr<H>>;rules:BlockCheckMode;span:Span;targeted_by_break:boolean}
}
export abstract class LoweringContext<H>{
    abstract readonly arena:{alloc<T>(value:T):T;alloc_from_iter<T>(items:T[]):readonly T[]}
    abstract readonly tcx:{features():Features}
    abstract lower_node_id(id:number):hir.HirId
    abstract lower_span(span:Span):Span
    abstract lower_expr(e:Expr):hir.Expr<H>
    abstract lower_pat(p:Pat):hir.Pat<H>
    abstract lower_item_ref(item:Item):hir.ItemId
    abstract lower_ty_alloc(t:Ty,context:ImplTraitContext):hir.Ty<H>
    abstract lower_unsafe_source(u:UnsafeSource):hir.UnsafeSource
    abstract alias_attrs(id:hir.HirId,target:hir.HirId):void
    abstract lower_attrs(id:hir.HirId,attrs:readonly Attribute[],span:Span,target:AstTarget):readonly Input<"AttrIr">[]
}
`);
}
