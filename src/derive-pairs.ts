import {thinVector} from "./attr-build-model";
import {block,discriminantHelper,methodShape,substructureShape} from "./derive-api";
import type {DeriveInputs} from "./derive-builders";
import {definition} from "./expansion-bridge";
import {signature,variantTags} from "./lint-handler";
import {need} from "./traversal-model";

export type Comparison="ordering"|"partial"|"equality";

// Ord invokes the same callback as PartialOrd. Keep the builder interfaces
// structurally compatible, including the conditional Directly constructor.
export function comparisonInputs(d:DeriveInputs,style:Comparison){
  const equal=style==="equality",s=d.ctx.scope,g=d.generic,ast=d.ast;
  const build=methodShape(d);
  substructureShape(d);
  for(const [name,kind] of [["Substructure","enum"],["FieldlessVariantsStrategy","enum"],["FieldInfo","struct"]])
    definition(s,name,kind,g.id);
  signature(g,`pub(crate) struct FieldInfo<'a>{
    pub span:Span,pub self_expr:Box<Expr>,pub other_selflike_expr:Option<Box<Expr>>,pub def:&'a ast::FieldDef,
  }`);
  signature(ast,"CoverageOff, DocHidden, Inline,");
  signature(build,"pub fn empty_generics(&self,span:Span)->ast::Generics");
  signature(build,"pub fn expr_call_intrinsic(&self,span:Span,intrinsic:Symbol,args:ThinVec<Box<ast::Expr>>,)->Box<ast::Expr>");
  need(s.prelude("Some")&&s.prelude("None"),"derive options");
  thinVector(s,1);thinVector(s,2);
  if(style!=="ordering")definition(s,"Expr","struct",ast.id);
  if(equal){
    for(const key of ["BinOpKind","BorrowKind","ExprKind"])definition(s,key,"enum",ast.id);
    definition(s,"Mutability","enum","rustc_ast_ir");
    for(const source of ["AddrOf(BorrowKind,Mutability,Box<Expr>),","Block(Box<Block>,Option<Label>),",
      "pub fn peel_refs(&self)->&Self","pub fn maybe_scalar(&self)->bool","pub enum BorrowKind{Ref,Raw,Pin,}"])
      signature(ast,source);
  }else{
    if(style==="partial")definition(s,"ItemKind","enum",ast.id);
    signature(g,"Directly(BlockOrExpr),");
    signature(d.base,"fn has_derive_ord(&self,expn_id:LocalExpnId)->bool;");
    signature(build,"pub fn std_path_all(&self,span:Span,components:&[Symbol],args:Vec<ast::GenericArg>,)->Path");
    const hygiene=d.base.find(["ExpnData"])?.owner;
    signature(hygiene,"pub fn expn_data(self)->ExpnData");
    signature(hygiene,"pub fn expect_local(self)->LocalExpnId");
    for(const source of ["Struct(Ident,Generics,VariantData),","Enum(Ident,Generics,EnumDef),",
      "pub fn fields(&self)->&[FieldDef]","Unit(NodeId),","Match(Box<Expr>,ThinVec<Arm>,MatchKind),",
      "pub body:Option<Box<Expr>>,"])signature(ast,source);
  }
  for(const id of ["param","ty_self_ref","expr_name",...equal?
    ["ty_name","expr_bool","expr_binary","expr_paren"]:
    ["ty_path","expr_call_global","expr_ref","expr_self","expr_some","expr_path","pat_path","arm","pat_some","pat_name","expr_match"]])
    d.methods.method(id);
  const helpers=style==="ordering"?"":discriminantHelper(d);
  const items=`    export interface Stmt { readonly span: Span }
    export interface Ty { readonly span: Span }
    export interface Generics { params: { kind: { tag: "Type" | "Const" | "Lifetime" } }[] }
    export const GeneratedAttr = { CoverageOff: "CoverageOff", DocHidden: "DocHidden", Inline: "Inline" } as const;
    export type GeneratedAttr = typeof GeneratedAttr[keyof typeof GeneratedAttr];
    export interface Expr {
        readonly span: Span;
        kind: ${equal?'{ tag: "AddrOf"; borrow: BorrowKind; mutability: Mutability; inner: Expr; arms: null } | { tag: "Block" | "Other"; borrow: null; mutability: null; inner: null; arms: null }':'{ tag: "Match"; borrow: null; mutability: null; inner: null; arms: Arm[] } | { tag: "Other"; borrow: null; mutability: null; inner: null; arms: null }'};
        clone(): Expr;
    }
${equal?"    export interface Item { readonly span: Span }":`    export interface Path { clone(): Path }
    export interface VariantData {
        tag: "Struct" | "Tuple" | "Unit";
        fields(): readonly object[];
    }
    export interface Item {
        readonly span: Span;
        kind: { data: null; tag: "Enum"; generics: Generics; enum_def: { variants: { data: VariantData }[] } }
            | { enum_def: null; tag: "Struct"; generics: Generics; data: VariantData }
            | { tag: "Other"; generics: null; data: null; enum_def: null };
    }
    export type GenericArg = { tag: "Type"; ty: Ty };
    export const GenericArg = { Type(ty: Ty): GenericArg { return { tag: "Type", ty }; } };`}`;
  const api=`    param_self_ref(span: Span): Param;
    generated_attr(span: Span, generated: ast.GeneratedAttr): Attribute;
    empty_generics(span: Span): ast.Generics;
    expr_call_intrinsic(span: Span, intrinsic: Symbol, args: Expr[]): Expr;${equal?"":`
    current_expansion: { id: { expn_data(): { parent: { expect_local(): number } } } };
    resolver: { has_derive_ord(expn_id: number): bool };
    std_path_all(span: Span, components: Symbol[], args: ast.GenericArg[]): Path;`}`;
  const slot=equal?"eq_func":"body_func";
  const support=`import { type Option, Some, None, type Box } from "@rc2ts/compat";
import { kw${equal?", Mutability, BinOpKind":""} } from "@rc2ts/expand/derive";
export { kw, type Box, Some, None${equal?", Mutability, BinOpKind":""} };
export type Expr = ast.Expr;
type Ty = ast.Ty;
type Attribute = { readonly span: Span };
type Param = { readonly span: Span };
type ThinVec<T> = T[];
const ThinVec = { new<T>(): T[] { return []; } };
${equal?variantTags(ast,"BorrowKind"):`export type Pat = { kind: { tag: "Wild" | "Other" } };
export type Arm = { pat: Pat; body: Option<Expr> };`}
${block}
export interface FieldInfo {
    span: Span;
    self_expr: Expr;
    other_selflike_expr: Option<Expr>;
    def: { ty: { peel_refs(): { kind: { maybe_scalar(): bool } } } };
}
export type Substructure =
    { tag: "Struct" | "EnumMatching"; fields: FieldInfo[]; match_expr: null }
    | { tag: "EnumDiscr"; fields: null; match_expr: Option<Expr> };
export interface MethodDef {
    name: Symbol;
    generics: ast.Generics;
    args: Param[];
    ret_ty: Ty;
    attributes: Attribute[];
    body: MethodBody;
}
export const FieldlessVariantsStrategy = { Unify: "Unify", Default: "Default" } as const;
type Callback = {
    ${slot}(cx: ExtCtxt, span: Span, substr: Substructure): BlockOrExpr;
    strategy: keyof typeof FieldlessVariantsStrategy;
    has_other_selflike_arg: bool;
};
type MethodBody = (Callback & { tag: "SubstructureFunc"; body: null })${equal?"":' | { tag: "Directly"; body: BlockOrExpr; body_func: null; strategy: null; has_other_selflike_arg: null }'};
export const MethodBody = {
    ${equal?"":`Directly(body: BlockOrExpr): MethodBody { return { tag: "Directly", body, body_func: null, strategy: null, has_other_selflike_arg: null }; },
    `}SubstructureFunc(init: Callback): MethodBody {
        return { tag: "SubstructureFunc", body: null, ${slot}: init.${slot}, strategy: init.strategy,
            has_other_selflike_arg: init.has_other_selflike_arg };
    }
};`;
  return {support,api,fields:"MethodDef[]",items,helpers};
}
