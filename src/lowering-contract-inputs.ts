import {definition} from "./expansion-bridge";
import {featureSymbol} from "./feature-issues";
import {signature} from "./lint-handler";
import {variants} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {need} from "./traversal-model";

function tag(s:RecordScope,name:string,variant:string,...types:string[]){
  const row=s.source().items.get(name)?.row;
  need(row,"enum "+name);
  const list=variants(row.slice(row.indexOf("{")+1,-1),a=>a.join("")==="stable_hash(ignore)"),item=list.get(variant);
  need(item&&!item.fields&&(item.tuple??[]).map(t=>t.join("")).join(",")===types.join(","),"shape of "+variant);
  return [...list.keys()].indexOf(variant);
}

export function contractInputs(ctx:RecordIndex,symbols:Set<string>,items:Set<string>){
  const s=ctx.scope,root=definition(s,"LoweringContext","struct","rustc_ast_lowering"),expr=root.child("expr"),blocks=root.child("block");
  need(blocks&&ctx.load(blocks)?.includes("lower_stmts(ast_stmts:readonly Stmt[])"),"complete statement lowering");
  const ast=definition(s,"rustc_ast::FnContract","struct","rustc_ast::ast");
  signature(ast,"pub struct FnContract{pub declarations:ThinVec<Stmt>,pub requires:Option<Box<Expr>>,pub ensures:Option<Box<Expr>>,}");
  signature(ast,"pub struct BindingMode(pub ByRef,pub Mutability);");
  signature(ast,"impl BindingMode{pub const NONE:Self=Self(ByRef::No,Mutability::Not);");
  signature(ast,"pub enum ByRef{Yes(Pinnedness,Mutability),No,}");
  const mut=definition(ast,"Mutability","enum","rustc_ast_ir");
  signature(mut,"pub enum Mutability{Not,Mut,}");
  const hir=definition(s,"rustc_hir::ExprKind","enum","rustc_hir::hir");
  definition(s,"rustc_hir::BindingMode","struct",ast.id);
  const hygiene=definition(s,"rustc_span::DesugaringKind","enum","rustc_span::hygiene");
  const ident=definition(s,"rustc_span::Ident","struct","rustc_span::symbol");
  signature(ident,'pub fn new(name:Symbol,span:Span)->Ident{if cfg!(debug_assertions)&&name==sym::empty{crate::span_bug!(span,"called `Ident::new` with empty symbol");}Ident{name,span}}');
  const ifTag=tag(hir,"ExprKind","If","&'hirExpr<'hir>","&'hirExpr<'hir>","Option<&'hirExpr<'hir>>");
  const retTag=tag(hir,"ExprKind","Ret","Option<&'hirExpr<'hir>>");
  const contract=tag(hygiene,"DesugaringKind","Contract");
  const lang=definition(s,"LangItem","enum","rustc_attr_ir::lang_items"),table=ctx.load(lang);
  need(table&&[...items].every(name=>table.includes("    "+name+": sym(K."+name+",")),"contract language items");
  const arc=s.find(["Arc"]);
  need(arc?.owner.id==="alloc::rcs::arc"&&arc.kind==="struct"&&arc.name==="Arc","Arc owner");
  const tcx=definition(root,"TyCtxt","struct","rustc_middle::ty::context");
  signature(tcx,"pub sess:&'tcx Session,");
  const session=definition(tcx,"Session","struct","rustc_session::session");
  signature(session,"pub fn contract_checks(&self)->bool{self.opts.unstable_opts.contract_checks.unwrap_or(false)}");
  signature(root,"contract_ensures:Option<(Span,Ident,HirId)>,");
  signature(root,"contract_ensures:None,");
  signature(root,"macro_rules! arena_vec{($this:expr;$($x:expr),*)=>($this.arena.alloc_from_iter([$($x),*]));}");
  signature(root,"macro_rules! allow{($($name:ident:$list:expr;)*)=>{$(static $name:LazyLock<Arc<[Symbol]>>=LazyLock::new(||$list.into());)*}}");
  signature(root,"allow!{ALLOW_CONTRACTS:[sym::contracts_internals];");
  signature(root,"fn pat_ident_binding_mode_mut( &mut self, span: Span, ident: Ident, bm: hir::BindingMode, ) -> (hir::Pat<'hir>, HirId) {");
  signature(root,"fn stmt_let_pat( &mut self, attrs: Option<&'hir [rustc_attr_ir::Attribute]>, span: Span, init: Option<&'hir hir::Expr<'hir>>, pat: &'hir hir::Pat<'hir>, source: hir::LocalSource, ) -> hir::Stmt<'hir> {");
  signature(root,"fn stmt_expr(&mut self, span: Span, expr: hir::Expr<'hir>) -> hir::Stmt<'hir> {");
  signature(root,"fn block_all( &mut self, span: Span, stmts: &'hir [hir::Stmt<'hir>], expr: Option<&'hir hir::Expr<'hir>>, ) -> &'hir hir::Block<'hir> {");
  signature(root,"fn block_expr(&mut self, expr: &'hir hir::Expr<'hir>) -> &'hir hir::Block<'hir> {");
  signature(root,"fn mark_span_with_reason( &self, reason: DesugaringKind, span: Span, allow_internal_unstable: Option<Arc<[Symbol]>>, ) -> Span {");
  signature(expr,"fn lower_expr_mut(&mut self, e: &Expr) -> hir::Expr<'hir> {");
  signature(expr,"fn expr_enum_variant_lang_item( &mut self, span: Span, lang_item: LangItem, fields: &'hir [hir::Expr<'hir>], ) -> hir::Expr<'hir> {");
  signature(expr,"fn block_expr_block( &mut self, expr: &'hir hir::Expr<'hir>, ) -> &'hir hir::Expr<'hir> {");
  signature(expr,"fn expr_ident( &mut self, sp: Span, ident: Ident, binding: HirId, ) -> &'hir hir::Expr<'hir> {");
  signature(expr,"fn expr_unit(&mut self, sp: Span) -> &'hir hir::Expr<'hir> {");
  signature(expr,"fn expr_bool_literal(&mut self, span: Span, val: bool) -> hir::Expr<'hir> {");
  signature(expr,"fn expr(&mut self, span: Span, kind: hir::ExprKind<'hir>) -> hir::Expr<'hir> {");
  signature(expr,"fn expr_block(&mut self, b: &'hir hir::Block<'hir>) -> hir::Expr<'hir> {");
  signature(expr,"fn expr_call_lang_item_fn( &mut self, span: Span, lang_item: LangItem, args: &'hir [hir::Expr<'hir>], ) -> &'hir hir::Expr<'hir> {");
  signature(expr,"fn expr_call_lang_item_fn_mut( &mut self, span: Span, lang_item: LangItem, args: &'hir [hir::Expr<'hir>], ) -> hir::Expr<'hir> {");
  const generated=[...symbols].map(name=>{
    const value=featureSymbol(s,name);
    need(value.length,"nonempty ident symbol");
    return name+":"+JSON.stringify(value);
  });
  return ctx.provide(s,"api",`import {LoweringContext as Base} from "${ctx.relative(blocks)}"
import {hir, type Expr,type Stmt} from "${ctx.relative(blocks,"api")}"
import {Ident,type Span} from "@rc2ts/token-compat";
import type {Option} from "@rc2ts/compat"
import {LangItem} from "${ctx.relative(lang)}"
export {None,Some,type Option} from "@rc2ts/compat"
export {Arc} from "@rc2ts/sync";
export {LangItem}
export const crate={ALLOW_CONTRACTS:[${JSON.stringify(featureSymbol(root,"contracts_internals"))}] as const}
export const sym={${generated.join(",")}} as const
export namespace rustc_span {
    export type Span=import("@rc2ts/token-compat").Span
    export type Ident=import("@rc2ts/token-compat").Ident
    export const DesugaringKind={Contract:${contract}} as const
}
export namespace rustc_ast {
    export type Expr=import("${ctx.relative(blocks,"api")}").Expr
    export type FnContract={declarations:readonly Stmt[]; requires:Option<Expr>; ensures:Option<Expr>}
}
export namespace rustc_hir {
    export type Expr<H>=hir.Expr<H>
    export type Stmt<H>=hir.Stmt<H>
    export type Block<H>=hir.Block<H>
    export type HirId=hir.HirId
    export const BindingMode={NONE:{by_ref:1,mutability:0}} as const
    export const LocalSource=hir.LocalSource
    export type ExprKind<H>={tag:${ifTag};condition:Expr<H>;thenExpr:Expr<H>;alternative:Option<Expr<H>>}|{tag:${retTag};value:Option<Expr<H>>}
    export const ExprKind={
        If<H>(condition:Expr<H>,thenExpr:Expr<H>,alternative:Option<Expr<H>>):ExprKind<H>{
            return {tag:${ifTag},condition,thenExpr,alternative}
        },
        Ret<H>(value:Option<Expr<H>>):ExprKind<H>{return {tag:${retTag},value}}
    }
}
export {Ident}
export abstract class LoweringContext<H> extends Base<H>{
    abstract readonly tcx: Base<H>["tcx"]&{sess:{contract_checks():boolean}}
    contract_ensures:Option<{span:Span;ident:Ident;id:hir.HirId}>=null
    abstract pat_ident_binding_mode_mut(span:Span,ident:Ident,mode:typeof rustc_hir.BindingMode.NONE):{pat:hir.Pat<H>;id:hir.HirId}
    abstract stmt_let_pat(attrs:null,span:Span,init:Option<hir.Expr<H>>,pat:hir.Pat<H>,source:hir.LocalSource):hir.Stmt<H>
    abstract stmt_expr(span:Span,expr:hir.Expr<H>):hir.Stmt<H>
    abstract block_all(span:Span,stmts:readonly hir.Stmt<H>[],expr:Option<hir.Expr<H>>):hir.Block<H>
    abstract block_expr(expr:hir.Expr<H>):hir.Block<H>
    abstract mark_span_with_reason(reason:typeof rustc_span.DesugaringKind.Contract,span:Span,allow:Option<readonly string[]>):Span
    abstract lower_expr_mut(e:Expr):hir.Expr<H>
    abstract expr_enum_variant_lang_item(span:Span,item:LangItem,fields:readonly hir.Expr<H>[]):hir.Expr<H>
    abstract block_expr_block(expr:hir.Expr<H>):hir.Expr<H>
    abstract expr_ident(span:Span,ident:Ident,binding:hir.HirId):hir.Expr<H>
    abstract expr_unit(span:Span):hir.Expr<H>
    abstract expr_bool_literal(span:Span,val:boolean):hir.Expr<H>
    abstract expr(span:Span,kind:rustc_hir.ExprKind<H>):hir.Expr<H>
    abstract expr_block(b:hir.Block<H>):hir.Expr<H>
    abstract expr_call_lang_item_fn(span:Span,item:LangItem,args:readonly hir.Expr<H>[]):hir.Expr<H>
    abstract expr_call_lang_item_fn_mut(span:Span,item:LangItem,args:readonly hir.Expr<H>[]):hir.Expr<H>
}
`);
}
