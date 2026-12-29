// Project the data passed through closure lowering, not the neighbouring
// resolver, allocator or body builders. The caller supplies those methods.
import {read} from "./choice-head";
import {definition} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {listedPatterns} from "./lint-find";
import {signature} from "./lint-handler";
import {stringToken} from "./record-code";
import {variants} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {need} from "./traversal-model";

function tag(owner:RecordScope,name:string,id:string,...payload:string[]){
  const d=owner.source().items.get(name);
  need(d&&d.row[d.start]==="enum","closure enum "+name);
  const all=variants(d.row.slice(d.row.indexOf("{")+1,-1)),entry=all.get(id);
  need(entry&&!entry.fields&&entry.tuple?.length===payload.length&&entry.tuple.every((t,i)=>t.join("")===payload[i]),"closure variant "+id);
  return [...all.keys()].indexOf(id);
}

function diagnostic(s:RecordScope,name:string){
  const owner=definition(s,name,"struct","rustc_ast_lowering::diagnostics"),d=owner.source().items.get(name);
  need(d&&d.attrs.length===2&&shape(d.attrs[0],"derive(Diagnostic)"),"span diagnostic");
  const a=read(d.attrs[1],"diag(@@msg,code=@code)"),message=stringToken(a.msg[0]);
  need(message&&!/[{}]/.test(message)&&/^E\d{4}$/.test(a.code[0]),"literal diagnostic");
  read(d.row.slice(d.start),"struct "+name+" {#[primary_span] pub fn_decl_span:Span,}");
  return 'export const '+name+'='+JSON.stringify({code:a.code[0],message})+' as const';
}

function adjacent(root:RecordScope,expr:RecordScope){
  signature(root,"struct LoweringContext<'a,'hir>{tcx:TyCtxt<'hir>,");
  signature(root,"arena:&'hir hir::Arena<'hir>,");
  signature(root,"coroutine_kind:Option<hir::CoroutineKind>,");
  signature(root,"move_expr_bindings:Vec<Option<expr::MoveExprState<'hir>>>,");
  signature(root,"fn dcx(&self)->DiagCtxtHandle<'hir>");
  signature(root,"fn lower_node_id(&mut self,ast_node_id:NodeId)->HirId");
  signature(root,"fn lower_span(&self,span:Span)->Span");
  signature(root,"fn lower_attrs(&mut self,id:HirId,attrs:&[Attribute],target_span:Span,ast_target:AstTarget<'_>,)->&'hir[rustc_attr_ir::Attribute]");
  signature(root,"fn with_new_scopes<T>(&mut self,scope_span:Span,f:impl FnOnce(&mut Self)->T)->T");
  signature(root,"fn local_def_id(&self,node:NodeId)->LocalDefId");
  signature(root,"fn lower_lifetime_binder(&mut self,binder:NodeId,generic_params:&[GenericParam],)->&'hir [hir::GenericParam<'hir>]");
  signature(root,"fn lower_fn_decl(&mut self,decl:&FnDecl,fn_node_id:NodeId,fn_hir_id:HirId,kind:FnDeclKind,coro:Option<CoroutineMarker>,discard_params:DiscardParams,)->&'hir hir::FnDecl<'hir>");
  signature(root,"enum FnDeclKind{Fn,Inherent,ExternFn,Closure,Pointer,Trait,Impl,}");
  signature(root,"enum DiscardParams{Yes,No,}");
  signature(expr,"#[derive(Default)] pub(super) struct MoveExprState<'hir>{pub(super) occurrences:Vec<MoveExprOccurrence<'hir>>,}");
  signature(expr,"pub(super) struct MoveExprOccurrence<'hir>{id:NodeId,pat:&'hir hir::Pat<'hir>,binding:HirId,}");
  signature(expr,"fn with_move_expr_bindings<T>(&mut self,state:Option<MoveExprState<'hir>>,f:impl FnOnce(&mut Self)->T,)->(T,Option<MoveExprState<'hir>>)");
  signature(expr,"fn lower_expr_with_move_exprs(&mut self,expr:hir::Expr<'hir>,move_expr_state:MoveExprState<'hir>,body:&Expr,whole_span:Span,)->hir::Expr<'hir>");
  signature(expr,"pub(super) fn lower_expr_mut(&mut self,e:&Expr)->hir::Expr<'hir>");
  signature(expr,"fn lower_capture_clause(&mut self,capture_clause:CaptureBy)->CaptureBy");
  signature(expr,"pub(super) fn maybe_forward_track_caller(&mut self,outer_hir_id:HirId,inner_hir_id:HirId)");
  const item=root.child("item");
  signature(item,"pub(super) fn lower_body(&mut self,f:impl FnOnce(&mut Self)->(&'hir [hir::Param<'hir>],hir::Expr<'hir>),)->hir::BodyId");
  signature(item,"pub(super) fn lower_fn_body(&mut self,decl:&FnDecl,contract:Option<&FnContract>,body:impl FnOnce(&mut Self)->hir::Expr<'hir>,)->hir::BodyId");
  signature(item,"pub(crate) fn lower_coroutine_body_with_moved_arguments(&mut self,decl:&FnDecl,lower_body:impl FnOnce(&mut LoweringContext<'_,'hir>)->hir::Expr<'hir>,fn_decl_span:Span,body_span:Span,coroutine_marker:CoroutineMarker,coroutine_source:hir::CoroutineSource,)->(&'hir [hir::Param<'hir>],hir::Expr<'hir>)");
  signature(item,"pub(super) fn lower_constness(&mut self,attrs:&[rustc_attr_ir::Attribute],c:Const,)->hir::Constness");
}

export function closureInputs(ctx:RecordIndex,args:Row,attr:string){
  const s=ctx.scope,root=definition(s,"LoweringContext","struct","rustc_ast_lowering");
  const expr=definition(s,"MoveExprState","struct",root.id+"::expr");
  adjacent(root,expr);
  const ast=definition(s,"Closure","struct","rustc_ast::ast");
  const hir=definition(s,"hir::Closure","struct","rustc_hir::hir");
  const target=definition(s,"AstTarget","enum","rustc_attr_ir::target");
  const movement=definition(s,"Movability","enum","rustc_ast_ir");
  for(const name of ["Expr","CoroutineMarker","FnDecl","GenericParam"])definition(s,name,"struct",ast.id);
  for(const name of ["CoroutineKind","CaptureBy","Const","ClosureBinder","FnRetTy"])definition(s,name,"enum",ast.id);
  definition(s,"FnDeclKind","enum",root.id);
  definition(s,"DiscardParams","enum",root.id);
  definition(s,"Span","struct","rustc_span::span_encoding");
  definition(s,"HirId","struct","rustc_hir_id");
  need(s.find(["NodeId"])?.indexType,"AST node index");
  const bug=s.macro(["span_bug"]);
  need(bug?.owner.id==="rustc_span::macros"&&bug.name==="span_bug","span bug");
  signature(bug.owner,"pub macro span_bug($span:expr,$($arg:tt)+){ $crate::macros::bug_impl(Some($span),std::format_args!($($arg)+),Location::caller()) }");
  signature(ast,"pub struct Expr{pub id:NodeId,pub kind:ExprKind,pub span:Span,pub attrs:AttrVec,");
  signature(ast,"pub struct Closure{pub binder:ClosureBinder,pub capture_clause:CaptureBy,pub constness:Const,pub coroutine_marker:Option<CoroutineMarker>,pub movability:Movability,pub fn_decl:Box<FnDecl>,pub body:Box<Expr>,pub fn_decl_span:Span,pub fn_arg_span:Span,}");
  signature(ast,"pub struct GenericParam{pub id:NodeId,");
  signature(ast,"pub struct CoroutineMarker{pub kind:CoroutineKind,pub span:Span,pub closure_id:NodeId,pub return_impl_trait_id:NodeId,}");
  signature(ast,"pub struct FnDecl{pub inputs:ThinVec<Param>,pub output:FnRetTy,}");
  signature(ast,"pub enum FnRetTy{Default(Span),Ty(Box<Ty>),}");
  signature(ast,"pub enum CoroutineKind{Async,Gen,AsyncGen,}");
  signature(ast,"pub enum ClosureBinder{NotPresent,For{span:Span,generic_params:ThinVec<GenericParam>,},}");
  signature(ast,"pub enum CaptureBy{Value{move_kw:Span,},Ref,Use{use_kw:Span,},}");
  signature(ast,"pub enum Const{Yes(Span),No,}");
  signature(hir,"pub struct Closure<'hir>{pub def_id:LocalDefId,pub binder:ClosureBinder,pub constness:Constness,pub capture_clause:CaptureBy,pub bound_generic_params:&'hir[GenericParam<'hir>],pub fn_decl:&'hir FnDecl<'hir>,pub body:BodyId,pub fn_decl_span:Span,pub fn_arg_span:Option<Span>,pub kind:ClosureKind,pub explicit_captures:&'hir[ExplicitCapture],}");
  signature(hir,"pub struct ExplicitCapture{pub var_hir_id:HirId,}");
  signature(hir,"pub enum ClosureBinder{Default,For{span:Span},}");
  signature(hir,"pub enum ClosureKind{Closure,Coroutine(CoroutineKind),CoroutineClosure(CoroutineDesugaring),}");
  signature(hir,"pub enum CoroutineKind{Desugared(CoroutineDesugaring,CoroutineSource),Coroutine(Movability),}");
  signature(hir,"pub enum CoroutineSource{Block,Closure,Fn,}");
  signature(hir,"pub enum CoroutineDesugaring{Async,Gen,AsyncGen,}");
  signature(hir,"pub enum Constness{Const{always:bool},NotConst,}");
  signature(hir,"pub struct BodyId{pub hir_id:HirId,}");
  signature(hir,"pub struct FnDecl<'hir>{pub inputs:&'hir[Ty<'hir>],");
  signature(hir,"pub struct Expr<'hir>{#[stable_hash(ignore)]pub hir_id:HirId,pub kind:ExprKind<'hir>,pub span:Span,");
  const targetTag=tag(target,"AstTarget","Closure","&'aClosure");
  const closure=tag(hir,"ExprKind","Closure","&'hirClosure<'hir>");
  const tuple=tag(hir,"ExprKind","Tup","&'hir[Expr<'hir>]");
  const block=tag(hir,"ExprKind","Block","&'hirBlock<'hir>","Option<Label>");
  signature(hir,"pub struct Block<'hir>{pub stmts:&'hir[Stmt<'hir>],pub expr:Option<&'hir Expr<'hir>>,#[stable_hash(ignore)]pub hir_id:HirId,pub rules:BlockCheckMode,pub span:Span,pub targeted_by_break:bool,}");
  signature(hir,"pub struct Stmt<'hir>{#[stable_hash(ignore)]pub hir_id:HirId,pub kind:StmtKind<'hir>,pub span:Span,}");
  const result="hir::CoroutineKind::Coroutine(Movability::Movable)";
  const all=listedPatterns(s,"find_attr",args,"attrs",attr,result),variant=all.get(attr);
  need(variant&&!variant.tuple&&!variant.fields&&!s.find([attr]),"unit marker");
  signature(movement,"pub enum Movability{Static,Movable,}");
  need(ctx.load(movement)?.includes("export enum Movability"),"Movability API");
  ctx.link(movement);
  return ctx.provide(s,"api",`import {Movability} from "${ctx.relative(movement)}"
import type {Option} from "@rc2ts/compat"
export {type Option,Some,None,has_list_attr as find_attr} from "@rc2ts/compat"
import type {Bounds as Span} from "@rc2ts/host"
export {span_bug} from "@rc2ts/host"
export {Movability,type Span}
export enum CoroutineKind { Async,Gen,AsyncGen }
export type CoroutineMarker={kind:CoroutineKind;span:Span;closure_id:NodeId;return_impl_trait_id:NodeId}
export type NodeId=number
export type HirId={owner:{def_id:{local_def_index:number}};local_id:{index():number}}
export type Const={tag:0,span:Span}|{tag:1}
export type CaptureBy={tag:0,move_kw:Span}|{tag:1}|{tag:2,use_kw:Span}
export type GenericParam={id:NodeId}
export type ClosureBinder={tag:0,span:null,generic_params:readonly GenericParam[]}|{tag:1,span:Span,generic_params:readonly GenericParam[]}
export const ClosureBinder={
    NotPresent:{tag:0,span:null,generic_params:[]} as const,
    For(span:Span,generic_params:readonly GenericParam[]):ClosureBinder{return {tag:1,span,generic_params}}
}
export type Expr={span:Span,id:NodeId,attrs:readonly AstAttribute[]}
export type AstAttribute={id:number}
export type FnDecl={inputs:readonly Param[],output:{tag:0,span:Span}|{tag:1,ty:Ty}}
export const FnRetTy={Default(span:Span){return {tag:0,span} as const}}
export type Param={id:NodeId,span:Span}
export type Ty={id:NodeId,span:Span}
export type Closure={binder:ClosureBinder,capture_clause:CaptureBy,constness:Const,coroutine_marker:Option<CoroutineMarker>,movability:Movability,fn_decl:FnDecl,body:Expr,fn_decl_span:Span,fn_arg_span:Span}
export type Attribute={tag:0,v0:number|{readonly tag:number}}|{tag:1|2}
export const AstTarget={Closure:${targetTag} as const}
export const ${attr}=${[...all.keys()].indexOf(attr)}
export const FnDeclKind={Closure:3} as const
export const DiscardParams={No:1} as const
export namespace hir {
    export const CoroutineDesugaring={Async:0,Gen:1,AsyncGen:2} as const
    export type CoroutineDesugaring=0|1|2
    export const CoroutineSource={Block:0,Closure:1,Fn:2} as const
    export type CoroutineSource=0|1|2
    export type CoroutineKind={tag:0,desugaring:CoroutineDesugaring,source:CoroutineSource}|{tag:1,movability:Movability}
    export const CoroutineKind={Coroutine(movability:Movability):CoroutineKind{return {tag:1,movability}}}
    export class ClosureKind{
        private constructor(readonly tag:0|1|2,readonly kind:CoroutineKind|null,readonly desugaring:CoroutineDesugaring|null){}
        static Closure(){return new ClosureKind(0,null,null)}
        static Coroutine(kind:CoroutineKind){return new ClosureKind(1,kind,null)}
        static CoroutineClosure(desugaring:CoroutineDesugaring){return new ClosureKind(2,null,desugaring)}
    }
    export type ClosureBinder={tag:0}|{tag:1,span:Span}
    export const ClosureBinder={Default:{tag:0} as const,For(span:Span):ClosureBinder{return {tag:1,span}}}
    export class BodyId{constructor(readonly hir_id:HirId){}}
    export type FnDecl={inputs:readonly {hir_id:HirId}[]}
    export type ExplicitCapture={var_hir_id:HirId}
    export type Constness={tag:0,always:boolean}|{tag:1}
    export type GenericParam={hir_id:HirId}
    export type Closure={def_id:{local_def_index:number},binder:ClosureBinder,constness:Constness,capture_clause:CaptureBy,bound_generic_params:readonly GenericParam[],fn_decl:FnDecl,body:BodyId,fn_decl_span:Span,fn_arg_span:Option<Span>,kind:ClosureKind,explicit_captures:readonly ExplicitCapture[]}
    export class ClosureExpr{readonly tag=${closure};constructor(readonly closure:Closure){}}
    export type Block={hir_id:HirId,stmts:readonly {hir_id:HirId,span:Span}[],expr:Option<Expr>,span:Span}
    export type ExprKind=ClosureExpr|{tag:${tuple},items:readonly Expr[]}|{tag:${block},block:Block,label:null}
    export const ExprKind={Closure:${closure} as const,Tup:${tuple} as const,Block:${block} as const}
    export class Expr{constructor(readonly hir_id:HirId,readonly kind:ExprKind,readonly span:Span){}}
    export type Param={hir_id:HirId}
}
export class MoveExprState{
    readonly occurrences:{id:NodeId,pat:{hir_id:HirId},binding:HirId}[]=[]
    static default(){return new MoveExprState()}
}
${diagnostic(s,"ClosureCannotBeStatic")}
${diagnostic(s,"CoroutineTooManyParameters")}
export type Diagnostic=(typeof ClosureCannotBeStatic|typeof CoroutineTooManyParameters)&{fn_decl_span:Span}
export abstract class Base{
    abstract readonly arena:{alloc<T>(value:T):T;alloc_from_iter<T>(items:T[]):readonly T[]}
    abstract readonly move_expr_bindings:Option<MoveExprState>[]
    abstract coroutine_kind:Option<hir.CoroutineKind>
    abstract lower_node_id(id:NodeId):HirId
    abstract lower_span(span:Span):Span
    abstract lower_attrs(id:HirId,attrs:readonly AstAttribute[],span:Span,target:{tag:typeof AstTarget.Closure,v0:Closure}):readonly Attribute[]
    abstract with_move_expr_bindings<T>(state:Option<MoveExprState>,f:(cx:this)=>T):{result:T,state:Option<MoveExprState>}
    abstract lower_expr_with_move_exprs(expr:hir.Expr,state:MoveExprState,body:Expr,span:Span):hir.Expr
    abstract local_def_id(id:NodeId):{local_def_index:number}
    abstract with_new_scopes<T>(span:Span,f:(cx:this)=>T):T
    abstract lower_fn_body(decl:FnDecl,contract:null,f:(cx:this)=>hir.Expr):hir.BodyId
    abstract lower_expr_mut(body:Expr):hir.Expr
    abstract lower_lifetime_binder(id:NodeId,params:readonly GenericParam[]):readonly hir.GenericParam[]
    abstract lower_fn_decl(decl:FnDecl,id:NodeId,hir_id:HirId,kind:3,coroutine:null,discard:1):hir.FnDecl
    abstract lower_capture_clause(capture_clause:CaptureBy):CaptureBy
    abstract lower_constness(attrs:readonly Attribute[],constness:Const):hir.Constness
    abstract dcx():{emit_err(diag:Diagnostic):void,span_err(span:Span,msg:string):void}
    abstract lower_body(f:(cx:this)=>{parameters:readonly hir.Param[],expr:hir.Expr}):hir.BodyId
    abstract lower_coroutine_body_with_moved_arguments(decl:FnDecl,f:(cx:this)=>hir.Expr,decl_span:Span,body_span:Span,marker:CoroutineMarker,source:typeof hir.CoroutineSource.Closure):{parameters:readonly hir.Param[],expr:hir.Expr}
    abstract maybe_forward_track_caller(outer:HirId,inner:HirId):void
}
`);
}
