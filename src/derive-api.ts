// Bind the AST operations used by a derive callback and validate the
// constructors before sharing them between direct and field-wise methods.
import {thinVector} from "./attr-build-model";
import {definition} from "./expansion-bridge";
import {signature} from "./lint-handler";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";
import type {DeriveInputs} from "./derive-builders";

type Style="direct"|"fields";
const blockSource=`pub(crate) struct BlockOrExpr(ThinVec<ast::Stmt>, Option<Box<Expr>>);

impl BlockOrExpr {
    pub(crate) fn new_stmts(stmts: ThinVec<ast::Stmt>) -> BlockOrExpr {
        BlockOrExpr(stmts, None)
    }

    pub(crate) fn new_expr(expr: Box<Expr>) -> BlockOrExpr {
        BlockOrExpr(ThinVec::new(), Some(expr))
    }

    pub(crate) fn new_mixed(stmts: ThinVec<ast::Stmt>, expr: Option<Box<Expr>>) -> BlockOrExpr {
        BlockOrExpr(stmts, expr)
    }

    }`;
export const block=`export type BlockOrExpr = [ThinVec<ast.Stmt>, Option<Box<Expr>>];
export const BlockOrExpr = {
    new_stmts(stmts: ThinVec<ast.Stmt>): BlockOrExpr {
        return [stmts, None];
    },
    new_expr(expr: Box<Expr>): BlockOrExpr {
        return [ThinVec.new(), Some(expr)];
    },
    new_mixed(stmts: ThinVec<ast.Stmt>, expr: Option<Box<Expr>>): BlockOrExpr {
        return [stmts, expr];
    }
};`;
const assertion=`fn assert_ty_bounds(
    cx: &ExtCtxt<'_>,
    stmts: &mut ThinVec<ast::Stmt>,
    ty: Box<ast::Ty>,
    span: Span,
    assert_path: &[Symbol],
) {
    let span = cx.with_def_site_ctxt(span);
    let assert_path = cx.std_path_all(span, assert_path, vec![GenericArg::Type(ty)]);
    stmts.push(cx.stmt_let_type_only(span, cx.ty_path(assert_path)));
}`;
const discriminate=`fn call_discriminant_value(cx: &ExtCtxt<'_>, span: Span, arg: Symbol) -> Box<ast::Expr> {
    cx.expr_call_intrinsic(span, sym::discriminant_value, thin_vec![cx.expr_name(span, arg)])
}`;

export function methodShape(d:DeriveInputs){
  const g=d.generic,s=d.ctx.scope;
  definition(s,"MethodDef","struct",g.id);
  definition(s,"MethodBody","enum",g.id);
  definition(s,"BlockOrExpr","struct",g.id);
  signature(g,`pub(crate) struct MethodDef<'a>{
    pub name:Symbol,pub generics:Generics,pub args:ThinVec<Param>,pub ret_ty:Box<ast::Ty>,
    pub attributes:ast::AttrVec,pub body:MethodBody<'a>,
  }`);
  signature(g,"pub(crate) struct BlockOrExpr(ThinVec<ast::Stmt>,Option<Box<Expr>>);");
  signature(g,blockSource.slice(blockSource.indexOf("impl"),blockSource.lastIndexOf("}")));
  checkSimilarity(g.id+"::BlockOrExpr",blockSource,block);
  const build=d.base.parent?.()?.child("build");
  for(const method of [
    "param_self_ref(&self,span:Span)->ast::Param",
    "generated_attr(&self,span:Span,generated:ast::GeneratedAttr)->ast::Attribute",
  ])signature(build,"pub fn "+method);
  return build;
}

export function substructureShape(d:DeriveInputs){
  const g=d.generic,s=d.ctx.scope;
  signature(g,`SubstructureFunc {
     body_func:Box<dyn Fn(&ExtCtxt<'_>,Span,Substructure<'_>)->BlockOrExpr+'a>,
     strategy:FieldlessVariantsStrategy,has_other_selflike_arg:bool,
  },`);
  signature(g,`pub(crate) enum Substructure<'a>{
    Struct(&'a ast::VariantData,Vec<FieldInfo<'a>>),
    EnumMatching(&'a ast::Variant,Vec<FieldInfo<'a>>),
    EnumDiscr(Option<Box<Expr>>),
  }`);
  signature(g,"pub(crate) enum FieldlessVariantsStrategy{Unify,Default,}");
  for(const k of ["Struct","EnumMatching","EnumDiscr"]){
    const v=s.variant([k]);
    need(v?.name==="Substructure"&&v.owner===g&&v.variant===k,"substructure variant "+k);
  }
}

export function discriminantHelper(d:DeriveInputs){
  const s=d.ctx.scope;
  definition(s,"call_discriminant_value","fn",d.paths.id);
  d.symbol(d.paths,"discriminant_value");
  need(s.find(["kw","SelfLower"])?.symbolValue==="self"&&s.prelude("None"),"self keyword");
  thinVector(d.paths,1);
  signature(d.paths,discriminate);
  const code=`export function call_discriminant_value(cx: ExtCtxt, span: Span, arg: Symbol): ast.Expr {
    return cx.expr_call_intrinsic(span, sym.discriminant_value, [cx.expr_name(span, arg)]);
}`;
  checkSimilarity(d.paths.id+"::call_discriminant_value",discriminate,code);
  return code;
}

function methods(d:DeriveInputs,style:Style){
  const g=d.generic,s=d.ctx.scope;
  const build=methodShape(d);
  d.methods.method("ty_unit");
  signature(d.ast,"CoverageOff, DocHidden, Inline,");
  const thin=thinVector(s,1);
  need(s.find(["ThinVec"])?.owner===thin,"ThinVec provider");
  if(style==="direct"){
    signature(g,"Directly(BlockOrExpr),");
    signature(d.base,"pub fn with_def_site_ctxt(&self,span:Span)->Span");
    signature(build,"pub fn empty_generics(&self,span:Span)->ast::Generics");
    signature(build,"pub fn std_path_all(&self,span:Span,components:&[Symbol],args:Vec<ast::GenericArg>,)->Path");
    signature(build,"pub fn stmt_let_type_only(&self,span:Span,ty:Box<ast::Ty>)->ast::Stmt");
    d.methods.method("ty_path");
    definition(s,"ast::ItemKind","enum",d.ast.id);
    definition(s,"ast::VariantData","enum",d.ast.id);
    for(const decl of ["Struct(Ident,Generics,VariantData),","Union(Ident,Generics,VariantData),",
      "Enum(Ident,Generics,EnumDef),","pub fn is_simple_path(&self)->Option<Symbol>",
      "pub fn fields(&self)->&[FieldDef]","impl Clone for Ty{fn clone(&self)->Self"]){
      signature(d.ast,decl);
    }
    const set=s.find(["FxHashSet"]);
    need(set?.name==="FxHashSet"&&set.hashSet&&set.owner.id==="rustc_hash"&&
      s.prelude("Some")&&s.prelude("Default"),"symbol set");
    signature(d.paths,assertion);
    const code=`export function assert_ty_bounds(
    cx: ExtCtxt,
    stmts: ast.Stmt[],
    ty: ast.Ty,
    span: Span,
    assert_path: Symbol[],
) {
    // Generate statement \`let _: assert_path<ty>;\`.
    span = cx.with_def_site_ctxt(span);
    let path = cx.std_path_all(span, assert_path, [GenericArg.Type(ty)]);
    stmts.push(cx.stmt_let_type_only(span, cx.ty_path(path)));
}`;
    checkSimilarity(d.paths.id+"::assert_ty_bounds",assertion,code);
    return code;
  }

  definition(s,"Substructure","enum",g.id);
  definition(s,"FieldlessVariantsStrategy","enum",g.id);
  definition(s,"Mutability","enum","rustc_ast_ir");
  const ident=definition(s,"Ident","struct","rustc_span::symbol");
  signature(ident,"pub fn new(name:Symbol,span:Span)->Ident");
  substructureShape(d);
  for(const name of ["ty_name","param","expr_path","expr_name","expr_call","expr_ref","stmt_expr"])d.methods.method(name);
  for(const method of [
    "trait_bound(&self,path:Path,is_const:bool)->ast::GenericBound",
    "typaram(&self,ident:Ident,bounds:ast::GenericBounds,default:Option<Box<ast::Ty>>,)->ast::GenericParam",
    "ty_ref(&self,span:Span,ty:Box<ast::Ty>,lifetime:Option<ast::Lifetime>,mutbl:ast::Mutability,)->Box<ast::Ty>",
    "expr_call_intrinsic(&self,span:Span,intrinsic:Symbol,args:ThinVec<Box<ast::Expr>>,)->Box<ast::Expr>",
  ])signature(build,"pub fn "+method);
  return discriminantHelper(d);
}

export function methodInputs(d:DeriveInputs,mode?:Style){
  if(!mode)return {support:"",api:"",fields:"SmallVec<never>",items:"    export interface Item { readonly span: Span }",helpers:""};
  const helpers=methods(d,mode);
  const direct=mode==="direct";
  const api=`    param_self_ref(span: Span): Param;
    generated_attr(span: Span, generated: ast.GeneratedAttr): Attribute;
${direct?`    with_def_site_ctxt(span: Span): Span;
    empty_generics(span: Span): ast.Generics;
    std_path_all(span: Span, components: Symbol[], args: GenericArg[]): Path;
    stmt_let_type_only(span: Span, ty: Ty): ast.Stmt;`:`    trait_bound(path: Path, is_const: bool): Bound;
    typaram(ident: Ident, bounds: Bound[], initial: null): GenericParam;
    ty_ref(span: Span, ty: Ty, lifetime: null, mutbl: Mutability): Ty;
    expr_call_intrinsic(span: Span, intrinsic: Symbol, args: Expr[]): Expr;`}`;
  const items=`    export interface Stmt { readonly span: Span }
    export interface Expr { readonly span: Span }
    export interface Ty { readonly span: Span }
    export const GeneratedAttr = { CoverageOff: "CoverageOff", DocHidden: "DocHidden", Inline: "Inline" } as const;
    export type GeneratedAttr = typeof GeneratedAttr[keyof typeof GeneratedAttr];
    export interface Generics {
        params: GenericParam[];
        where_clause: { has_where_token: bool; predicates: object[]; span: Span };
        span: Span;
    }
${direct?`    export interface VariantData {
        fields(): readonly { span: Span; ty: Ty & { clone(): Ty; kind: { is_simple_path(): Option<Symbol> } } }[];
    }
    export interface Item {
        readonly span: Span;
        readonly kind: { tag: "Struct" | "Union"; vdata: VariantData; enum_def: null } |
            { tag: "Enum"; vdata: null; enum_def: { variants: readonly { data: VariantData }[] } };
    }`:`    export interface Item { readonly span: Span }`}`;
  const support=`import { type Option, Some, None, type Box } from "@rc2ts/compat";
export { None };
type Expr = ast.Expr;
type Stmt = ast.Stmt;
type Ty = ast.Ty;
type Bound = object;
type GenericParam = object;
type Attribute = { readonly span: Span };
type Param = { readonly span: Span };
type ThinVec<T> = T[];
export const ThinVec = { new<T>(): T[] { return []; } };
${block}
export interface MethodDef {
    name: Symbol;
    generics: ast.Generics;
    args: Param[];
    ret_ty: Ty;
    attributes: Attribute[];
    ${direct?"direct_body":"field_body"}: MethodBody;
}
${direct?`type GenericArg = { tag: "Type"; ty: Ty };
const GenericArg = { Type(ty: Ty): GenericArg { return { tag: "Type", ty }; } };
type MethodBody = { tag: "Directly"; body: BlockOrExpr };
export const MethodBody = { Directly(body: BlockOrExpr): MethodBody { return { tag: "Directly", body }; } };`:`import { Ident, Mutability, kw } from "@rc2ts/expand/derive";
export { Ident, Mutability, kw };
export const FieldlessVariantsStrategy = { Unify: "Unify", Default: "Default" } as const;
type FieldInfo = { span: Span; self_expr: Expr };
export type Substructure =
    { tag: "Struct" | "EnumMatching"; fields: FieldInfo[]; match_expr: null } |
    { tag: "EnumDiscr"; fields: null; match_expr: Option<Expr> };
interface MethodBody {
    tag: "SubstructureFunc";
    body_func(cx: ExtCtxt, span: Span, substr: Substructure): BlockOrExpr;
    strategy: keyof typeof FieldlessVariantsStrategy;
    has_other_selflike_arg: bool;
}
export const MethodBody = {
    SubstructureFunc(init: Omit<MethodBody, "tag">): MethodBody {
        return { tag: "SubstructureFunc", body_func: init.body_func, strategy: init.strategy,\n            has_other_selflike_arg: init.has_other_selflike_arg };
    }
};`}`;
  return {support,api,fields:"MethodDef[]",items,helpers};
}
