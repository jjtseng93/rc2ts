import {signature} from "./lint-handler";
import {thirBlockData} from "./mirror-inputs";
import {choices} from "./filtered-records";
import {verifyEvent} from "./linked-schema";
import {entries,find,same} from "./query-contract";
import type {RecordIndex} from "./record-index";
import type {Captures} from "./choice-head";
import {need} from "./traversal-model";
import type {Directives} from "./use";

// Builder methods outside the translated chain are input methods. Keep
// their signatures bound to the same underlying builder, pattern and ids.
export function blockInputs(ctx:RecordIndex,d:Directives,a:Captures){
  const s=ctx.scope;
  const names=new Set(["Scope","Builder","BlockAnd","BlockAndExtension","LintLevel","BlockFrame","Span","DeclareLetBindings","ScheduleDrops"]);
  const globs=new Set(["rustc_middle::mir","rustc_middle::thir"]);
  const other=new Set(["rustc_middle::ty","tracing::debug","rustc_span::span_bug","crate::builder::ForGuard::OutsideGuard"]);
  for(const u of d.uses){
    const path=u.path.join("::");
    need(!u.vis&&!u.extern,"builder extension import");
    if(u.glob)need(globs.delete(path),"IR glob");
    else if(!other.delete(path)){
      need(names.delete(u.local)&&u.local===u.path.at(-1),"builder import "+path);
      same(s,path,find(s,u.local));
    }else need(u.local===u.path.at(-1),"extension binding");
  }
  need(!names.size&&!globs.size&&!other.size&&!d.modules.length&&
    ["Vec","matches","Some","None","assert"].every(k=>s.prelude(k)),"builder bindings");
  verifyEvent(s,"debug",[a.fmt[0],",","pattern"]);
  const b=find(s,"Builder").owner,scope=find(s,"LintLevel").owner,matches=find(s,"ScheduleDrops").owner;
  need(s.macro(["unpack"])?.owner===b&&s.macro(["span_bug"])?.owner.id==="rustc_span::macros","block macros");
  const expr=b.child("expr"),stmt=expr?.child("stmt"),temp=expr?.child("as_temp"),operand=expr?.child("as_operand");
  need(stmt&&temp&&operand&&ctx.load(stmt)?.includes("public stmt_expr("),"missing statement translation");
  for(const k of ["Builder","BlockAnd","BlockAndExtension","BlockFrame","LintLevel","SourceInfo","BlockId","Place","ExprId","BasicBlock"])
    same(stmt,k,find(s,k));
  same(stmt,"region::Scope",find(s,"Scope"));
  same(b,"ForGuard",find(s,"crate::builder::ForGuard"));
  same(matches,"DeclareLetBindings",find(s,"DeclareLetBindings"));
  const thir=find(s,"Block").owner;
  thirBlockData(thir);
  same(thir,"Span",find(s,"Span"));
  signature(thir,"pub struct LocalVarId(pub HirId);");
  signature(find(s,"Scope").owner,"pub fn span(&self,tcx:TyCtxt<'_>,scope_tree:&ScopeTree)->Span{");
  const sty=find(s,"ty::TyKind").owner;
  signature(sty,"pub type TyKind<'tcx>=ir::TyKind<TyCtxt<'tcx>>;");
  const ir=find(sty,"ir::TyKind");
  signature(ir.owner,"Alias(IsRigid,AliasTy<I>),");
  const tagsOfTy=[...entries(ir).keys()].filter(t=>t!=="Alias");
  const aliases=[...entries(find(ir.owner,"AliasTyKind")).keys()];
  need(aliases.includes("Opaque"),"opaque alias");
  const union=(ts:string[])=>ts.map(t=>JSON.stringify(t)).join("|");
  signature(sty,"pub fn is_unit(self)->bool{");
  signature(sty,"pub fn kind(self)->TyKind<'tcx>{");
  signature(find(s,"Statement").owner,"pub fn ty<D:?Sized>(&self,local_decls:&D,tcx:TyCtxt<'tcx>)->PlaceTy<'tcx>");
  signature(b,"source_scope:SourceScope,");
  signature(scope,"pub(crate)fn in_scope<F,R>(&mut self,(region_scope,source_info):(region::Scope,SourceInfo),lint_level:LintLevel,f:F,)-> BlockAnd<R> where F:FnOnce(&mut Builder<'a,'tcx>)-> BlockAnd<R>,{");
  signature(scope,"pub(crate)fn push_scope(&mut self,region_scope:region::Scope){");
  signature(scope,"pub(crate)fn pop_scope(&mut self,region_scope:region::Scope,mut block:BasicBlock,)-> BlockAnd<()>{");
  signature(scope,"pub(crate)fn in_if_then_scope(&mut self,region_scope:region::Scope,span:Span,f:impl FnOnce(&mut Builder<'a,'tcx>)-> BlockAnd<()>,)->(BasicBlock,BasicBlock){");
  signature(scope,"pub(crate)fn in_breakable_scope<F>(&mut self,loop_block:Option<BasicBlock>,break_destination:Place<'tcx>,span:Span,f:F,)-> BlockAnd<()> where F:FnOnce(&mut Builder<'a,'tcx>)-> Option<BlockAnd<()>>,{");
  signature(scope,"pub(crate)fn new_source_scope(&mut self,span:Span,lint_level:LintLevel)-> SourceScope{");
  signature(b,"fn currently_ignores_tail_results(&self)-> bool{");
  signature(b,"fn is_tail_expr(&self)-> bool{");
  signature(b,"fn is_statement(&self)-> bool{");
  signature(b,"fn and<T>(self,v:T)-> BlockAnd<T>{");
  signature(matches,"pub(crate)fn declare_bindings(&mut self,mut visibility_scope:Option<SourceScope>,scope_span:Span,pattern:&Pat<'tcx>,guard:Option<ExprId>,opt_match_place:Option<(Option<&Place<'tcx>>,Span)>,)-> Option<SourceScope>{");
  signature(matches,"pub(super)fn expr_into_pattern(&mut self,mut block:BasicBlock,irrefutable_pat:&Pat<'tcx>,initializer_id:ExprId,)-> BlockAnd<()>{");
  signature(matches,"pub(crate)fn storage_live_binding(&mut self,block:BasicBlock,var:LocalVarId,span:Span,is_shorthand:bool,for_guard:ForGuard,schedule_drop:ScheduleDrops,)-> Place<'tcx>{");
  signature(matches,"pub(crate)fn schedule_drop_for_binding(&mut self,var:LocalVarId,span:Span,for_guard:ForGuard,){");
  signature(matches,"pub(super)fn visit_primary_bindings(&mut self,pattern:&Pat<'tcx>,f:&mut impl FnMut(&mut Self,LocalVarId,Span),){");
  signature(matches,"pub(crate)fn lower_fallible_let(&mut self,mut block:BasicBlock,pat:&Pat<'tcx>,scrutinee_id:ExprId,source_scope:Option<SourceScope>,scope_span:Span,declare_let_bindings:DeclareLetBindings,)-> BlockAnd<()>{");
  signature(b.child("misc"),"pub(crate)fn temp(&mut self,ty:Ty<'tcx>,span:Span)-> Place<'tcx>{");
  signature(scope,"enum LintLevel{Inherited,Explicit(HirId),}");
  signature(b,"enum ForGuard{RefWithinGuard,OutsideGuard,}");
  signature(b,"enum BlockFrame{Statement{ignores_expr_result:bool,},TailExpr{info:BlockTailInfo},SubExpr,}");
  signature(matches,"enum ScheduleDrops{Yes,No,}");
  signature(matches,"enum DeclareLetBindings{Yes,No,LetNotPermitted,}");
  const tags=choices(find(s,"PatKind"));
  need(tags.has("Wild"),"pattern wildcard");
  const idx=find(s,"StmtId");
  need(idx.indexType&&idx.indexMax,"statement index");
  ctx.provide(s,"api",`import {Builder} from "${ctx.relative(stmt)}";
import {BlockFrame as Frame,type Frame as Parent} from "${ctx.relative(stmt,"api")}";
import {LintLevel as Lint,type Scope,type Operand} from "${ctx.relative(operand,"api")}";
import type {BlockTailInfo,Ty} from "${ctx.relative(temp,"api")}";
import type {SourceInfo,BlockAnd,Place as Target} from "@rc2ts/mir";
import {newtype_index,type HirId} from "@rc2ts/collections";
import type {BlockId,StmtId,ExprId} from "${ctx.relative(thir,"types")}";
export type {BlockId,StmtId,ExprId,Scope,SourceInfo};
export {BlockAnd} from "@rc2ts/mir";
export {Some,None,assert} from "@rc2ts/compat";
export {BlockTailInfo} from "${ctx.relative(stmt,"api")}";
export type BasicBlock=number;
export type Span=SourceInfo["span"];
export const StmtIndex=newtype_index<StmtId>(${idx.indexMax});
export const LintLevel={Inherited:{tag:"Inherited"},Explicit:Lint.Explicit} as const;
export type LintLevel=Lint|typeof LintLevel.Inherited;
export const BlockFrame={
    TailExpr:Frame.TailExpr,
    Statement({ignores_expr_result}:{ignores_expr_result:boolean}){return {tag:"Statement",info:undefined,ignores_expr_result} as const;}
};
export type FrameData=Parent|ReturnType<typeof BlockFrame.Statement>;
export const TerminatorKind={Unreachable:{tag:"Unreachable",target:undefined,loop_hint_attrs:undefined}} as const;
export enum DeclareLetBindings{Yes,No,LetNotPermitted}
export enum ScheduleDrops{Yes,No}
export enum ForGuard{RefWithinGuard,OutsideGuard}
export const OutsideGuard=ForGuard.OutsideGuard;
type Context<T>=Builder<T>["tcx"]&{types:{unit:"()";never:Ty<T>}};
export type Region<T>=Scope&{span(tcx:Context<T>,tree:object):Span};
export type Pattern={kind:{tag:${Array.from(tags.keys(),t=>JSON.stringify(t)).join("|")}}};
export interface Block{
    region_scope:Scope;span:Span;stmts:readonly StmtId[];expr:ExprId|null;targeted_by_break:boolean;
}
type Binding<T>={remainder_scope:Region<T>;init_scope:Region<T>;pattern:Pattern;initializer:ExprId|null;hir_id:HirId;else_block:BlockId|null;span:Span};
export type Stmt<T>={kind:{tag:"Expr";Expr:{scope:Scope;expr:ExprId}}|{tag:"Let";Let:Binding<T>}};
export interface Place<T> extends Target<T>{
    ty(locals:Builder<T>["local_decls"],tcx:Context<T>):{
        ty:{is_unit():boolean;kind():{tag:${union(tagsOfTy)}}|{tag:"Alias";alias:{kind:{tag:${union(aliases)}}}}}
    };
}
export abstract class BuilderState<T> extends Builder<T>{
    abstract readonly tcx:Context<T>;
    abstract source_scope:number;
    abstract readonly region_scope_tree:object;
    abstract readonly thir:{at(id:number):ReturnType<Builder<T>["thir"]["at"]>;block(id:BlockId):Block;stmt(id:StmtId):Stmt<T>};
    abstract readonly block_context:{
        push(data:FrameData):void;pop():{is_tail_expr():boolean;is_statement():boolean}|null;
        currently_ignores_tail_results():boolean;currently_in_block_tail():BlockTailInfo|null;
    };
    abstract in_scope<R extends number|Operand<T>|void>(region:[Scope,SourceInfo],lint:LintLevel,fn:(self:this)=>BlockAnd<R>):BlockAnd<R>;
    abstract in_breakable_scope(loop:number|null,destination:Place<T>,span:Span,fn:(self:this)=>BlockAnd<void>|null):BlockAnd<void>;
    abstract in_if_then_scope(scope:Scope,span:Span,fn:(self:this)=>BlockAnd<void>):[number,number];
    abstract push_scope(scope:Scope):void;
    abstract pop_scope(scope:Scope,block:number):BlockAnd<void>;
    abstract new_source_scope(span:Span,lint:LintLevel):number;
    abstract temp(ty:Ty<T>,span:Span):Place<T>;
    abstract declare_bindings(visibility:number|null,span:Span,pattern:Pattern,guard:ExprId|null,match:[Place<T>|null,Span]|null):number|null;
    abstract expr_into_pattern(block:number,pattern:Pattern,id:ExprId):BlockAnd<void>;
    abstract lower_fallible_let(block:number,pattern:Pattern,id:ExprId,source:number|null,span:Span,declare:DeclareLetBindings):BlockAnd<void>;
    abstract visit_primary_bindings(pattern:Pattern,fn:(self:this,node:HirId,span:Span)=>void):void;
    abstract storage_live_binding(block:number,node:HirId,span:Span,shorthand:boolean,guard:ForGuard,drop:ScheduleDrops):Target<T>;
    abstract schedule_drop_for_binding(node:HirId,span:Span,guard:ForGuard):void;
}
`);
  return ctx.relative(s,"api");
}
