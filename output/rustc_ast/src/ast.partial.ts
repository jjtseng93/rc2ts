import { Ident, Span, ThinVec, thin_vec, Box, Option, bool, NodeId, DUMMY_NODE_ID, LazyTokenStream, GenericArgs, RestrictionKind, AttrId,
    unit, variant, arg, ret, marked, Variant, entry, PatKind,
    GenericParamKind, GenericBounds, WherePredicateKind, LocalKind, dual, call, unary, mac, lit, fmt, expr, Pair, pair, Symbol, FormatArgs, usize, u8 } from "../../../src/ast";
import { CommentKind, Delimiter, Lit } from "./token.partial";
import { DelimSpan, TokenStream } from "./tokenstream.partial";
const kw = { PathRoot: "{{root}}" };

export type AttrVec=ThinVec<Attribute>;

export class Path {
    constructor(public span: Span, public segments: ThinVec<PathSegment>) {}
    public static from_ident(ident: Ident): Path {
        let segments = thin_vec(PathSegment.from_ident(ident));
        return new Path(ident.span, segments);
    }
    public is_global(): bool {
        let self = this;
        return self.segments[0]?.ident.name === kw.PathRoot;
    }
    public is_single_argless_ident(): bool {
        let self = this;
        return self.segments.length === 1 && self.segments[0].args === null;
    }
    public as_single_argless_ident(): Option<Ident> {
        let self = this;
        return self.is_single_argless_ident() ? self.segments[0].ident : null;
    }
}

export class PathSegment {
    constructor(public ident: Ident, public id: NodeId, public args: Option<Box<GenericArgs>>) {}
    public static from_ident(ident: Ident): PathSegment {
        return new PathSegment(ident, DUMMY_NODE_ID, null);
    }
    public static path_root(span: Span): PathSegment {
        return PathSegment.from_ident(Ident.new(kw.PathRoot, span));
    }
}

export interface MacCallStmt {
    mac: Box<MacCall>,
    style: MacStmtStyle,
    attrs: AttrVec,
    tokens: Option<LazyTokenStream>,
}

export interface MacroDef {
    body: Box<DelimArgs>,
    macro_rules: bool,
    eii_declaration: Option<EiiDecl>,
}

export interface EiiDecl {
    foreign_item: Path,
    impl_unsafe: bool,
}

export enum MacStmtStyle {
    Semicolon,
    Braces,
    NoBraces,
}

export class MacCall {
    constructor(public path: Path, public args: Box<DelimArgs>) {}
    public span(): Span {
        let self = this;
        if (!(self.args.dspan instanceof DelimSpan)) throw Error("span");
        return Span.to(self.path.span, self.args.dspan.entire());
    }
}

export class DelimArgs {
    constructor(public dspan: DelimSpan, public delim: Delimiter, public tokens: TokenStream) {}
    public need_semicolon(): bool {
        let self = this;
        return self.delim !== Delimiter.Brace;
    }
}

export type StrStyle = Option<u8>;
export const StrStyle = { Cooked: null, Raw: (n: u8) => n };

export const StmtKind = {
    Let: variant<Box<Local>>()("Let"),
    Item: variant<Box<Item>>()("Item"),
    Expr: expr<Box<Expr>>()("Expr"),
    Semi: expr<Box<Expr>>()("Semi"),
    Empty: unit("Empty"),
    MacCall: variant<Box<MacCallStmt>>()("MacCall"),
};
export type StmtKind = Variant<typeof StmtKind>;

export const BlockCheckMode = {
    Default: unit("Default"),
    Unsafe: variant<UnsafeSource>()("Unsafe"),
};
export type BlockCheckMode = Variant<typeof BlockCheckMode>;

export enum UnsafeSource {
    CompilerGenerated,
    UserProvided,
}

export enum UnOp {
    Deref,
    Not,
    Neg,
}

export enum CoroutineKind {
    Async,
    Gen,
    AsyncGen,
}

export const FnRetTy = {
    Default: ret<Span>()("Default"),
    Ty: ret<Box<Ty>>()("Ty"),
};
export type FnRetTy = Variant<typeof FnRetTy>;

export const Const = {
    Yes: marked<Span>()("Yes"),
    No: unit("No"),
};
export type Const = Variant<typeof Const>;

export const Safety = {
    Unsafe: marked<Span>()("Unsafe"),
    Safe: marked<Span>()("Safe"),
    Default: unit("Default"),
};
export type Safety = Variant<typeof Safety>;

export type AttrKind = Pair<CommentKind, Symbol>;
export const AttrKind = { DocComment: pair<CommentKind, Symbol>() };

export type LitKind = Pair<Symbol, StrStyle>;
export const LitKind = { Str: pair<Symbol, StrStyle>() };

export const ExprKind = {
    Array: variant<ThinVec<Box<Expr>>>()("Array"),
    Call: call<Box<Expr>, ThinVec<Box<Expr>>>()("Call"),
    MethodCall: variant<Box<MethodCall>>()("MethodCall"),
    Tup: variant<ThinVec<Box<Expr>>>()("Tup"),
    Unary: unary<UnOp, Box<Expr>>()("Unary"),
    Lit: lit<Lit>()("Lit"),
    Block: dual<Box<Block>, Option<Label>>()("Block"),
    Path: dual<Option<Box<QSelf>>, Path>()("Path"),
    MacCall: mac<Box<MacCall>>()("MacCall"),
    Paren: variant<Box<Expr>>()("Paren"),
    FormatArgs: fmt<Box<FormatArgs>>()("FormatArgs"),
};
export type ExprKind = Variant<typeof ExprKind>;

export const TyKind = {
    FnPtr: arg<Box<FnPtrTy>>()("FnPtr"),
    UnsafeBinder: arg<Box<UnsafeBinderTy>>()("UnsafeBinder"),
    Never: unit("Never"),
    Tup: arg<ThinVec<Box<Ty>>>()("Tup"),
    Paren: arg<Box<Ty>>()("Paren"),
    Infer: unit("Infer"),
};
export type TyKind = Variant<typeof TyKind>;

export const ItemKind = {
    Fn: entry<Box<Fn>>()("Fn"),
};
export type ItemKind = Variant<typeof ItemKind>;

export enum AttrStyle {
    Outer,
    Inner,
}

export enum Extern {
    None,
}

export enum VisibilityKind {
    Public,
    Inherited,
}

export enum Defaultness {
    Implicit,
}

export class CoroutineMarker {
    constructor(public kind: CoroutineKind, public span: Span, public closure_id: NodeId, public return_impl_trait_id: NodeId) {}
    public static new(kind: CoroutineKind,span: Span): CoroutineMarker {
        return new CoroutineMarker(kind, span, DUMMY_NODE_ID, DUMMY_NODE_ID);
    }
}

export class Stmt {
    constructor(public id: NodeId, public kind: StmtKind, public span: Span) {}
    public has_trailing_semicolon(): bool {
        let self = this;
        if (self.kind.tag === "Semi") return true;
        if (self.kind.tag === "MacCall") return self.kind.data.style === MacStmtStyle.Semicolon;
        return false;
    }
    public add_trailing_semicolon(): Stmt {
        let self = this;
        if (self.kind.tag === "Expr") self.kind = StmtKind.Semi(self.kind.expr);
        else if (self.kind.tag === "MacCall") {
            let mac = self.kind.data;
            mac.style = MacStmtStyle.Semicolon;
        }
        return self;
    }
}

export interface MetaItemLit {
    symbol: Symbol,
    suffix: Option<Symbol>,
    kind: LitKind,
    span: Span,
}

export interface StrLit {
    symbol: Symbol,
    suffix: Option<Symbol>,
    symbol_unescaped: Symbol,
    style: StrStyle,
    span: Span,
}

export interface Label {
    ident: Ident,
}

export interface ExprField {
    attrs: AttrVec,
    id: NodeId,
    span: Span,
    ident: Ident,
    expr: Box<Expr>,
    is_shorthand: bool,
    is_placeholder: bool,
}

export interface QSelf {
    ty: Box<Ty>,
    path_span: Span,
    position: usize,
}

export interface MethodCall {
    seg: PathSegment,
    receiver: Box<Expr>,
    args: ThinVec<Box<Expr>>,
    span: Span,
}

export interface ParenthesizedArgs {
    span: Span,
    inputs: ThinVec<Param>,
    inputs_span: Span,
    output: FnRetTy,
}

export interface Attribute {
    kind: AttrKind,
    id: AttrId,
    style: AttrStyle,
    span: Span,
}

export interface FieldDef {
    attrs: AttrVec,
    id: NodeId,
    span: Span,
    vis: Visibility,
    extras: Option<Box<FieldDefExtras>>,
    ident: Option<Ident>,
    ty: Box<Ty>,
    is_placeholder: bool,
}

export interface FieldDefExtras {
    safety: Safety,
    mut_restriction: MutRestriction,
    default: Option<AnonConst>,
}

export interface MutRestriction {
    kind: RestrictionKind,
    span: Span,
}

export interface AnonConst {
    id: NodeId,
    value: Box<Expr>,
}

export interface GenericParam {
    id: NodeId,
    ident: Ident,
    attrs: AttrVec,
    bounds: GenericBounds,
    is_placeholder: bool,
    kind: GenericParamKind,
    colon_span: Option<Span>,
}

export class Expr {
    constructor(public id: NodeId, public kind: ExprKind, public span: Span, public attrs: AttrVec, public tokens: Option<LazyTokenStream>) {}
}

export interface Local {
    id: NodeId,
    super_: Option<Span>,
    pat: Box<Pat>,
    ty: Option<Box<Ty>>,
    kind: LocalKind,
    span: Span,
    colon_sp: Option<Span>,
    attrs: AttrVec,
    tokens: Option<LazyTokenStream>,
}

export interface Pat {
    id: NodeId,
    kind: PatKind,
    span: Span,
}

export interface Ty {
    id: NodeId,
    kind: TyKind,
    span: Span,
}

export interface Visibility {
    kind: VisibilityKind,
    span: Span,
}

export interface WherePredicate {
    attrs: AttrVec,
    kind: WherePredicateKind,
    id: NodeId,
    span: Span,
    is_placeholder: bool,
}

export interface WhereClause {
    has_where_token: bool,
    predicates: ThinVec<WherePredicate>,
    span: Span,
}

export interface Generics {
    params: ThinVec<GenericParam>,
    where_clause: WhereClause,
    span: Span,
}

export interface FnContract {
    declarations: ThinVec<Stmt>,
    requires: Option<Box<Expr>>,
    ensures: Option<Box<Expr>>,
}

export interface EiiImpl {
    node_id: NodeId,
    eii_macro_path: Path,
    known_eii_macro_resolution: Option<Path>,
    impl_safety: Safety,
    span: Span,
    inner_span: Span,
    is_default: bool,
}

export interface Block {
    stmts: ThinVec<Stmt>,
    id: NodeId,
    rules: BlockCheckMode,
    span: Span,
}

export interface Param {
    attrs: AttrVec,
    ty: Box<Ty>,
    pat: Box<Pat>,
    id: NodeId,
    span: Span,
    is_placeholder: bool,
    has_const_keyword: bool,
}

export interface FnDecl {
    inputs: ThinVec<Param>,
    output: FnRetTy,
}

export interface FnPtrTy {
    safety: Safety,
    ext: Extern,
    generic_params: ThinVec<GenericParam>,
    decl: Box<FnDecl>,
    decl_span: Span,
}

export interface UnsafeBinderTy {
    generic_params: ThinVec<GenericParam>,
    inner_ty: Box<Ty>,
}

export interface TyAlias {
    defaultness: Defaultness,
    ident: Ident,
    generics: Generics,
    after_where_clause: WhereClause,
    bounds: GenericBounds,
    ty: Option<Box<Ty>>,
}

export interface ConstItem {
    defaultness: Defaultness,
    ident: Ident,
    generics: Generics,
    ty: Box<Ty>,
    body: Option<Box<Expr>>,
    define_opaque: Option<ThinVec<[NodeId, Path]>>,
}

export interface TraitAlias {
    constness: Const,
    ident: Ident,
    generics: Generics,
    bounds: GenericBounds,
}

export interface FnHeader {
    constness: Const,
    coroutine_marker: Option<CoroutineMarker>,
    safety: Safety,
    ext: Extern,
}

export interface FnSig {
    header: FnHeader,
    decl: Box<FnDecl>,
    span: Span,
}

export interface Fn {
    defaultness: Defaultness,
    ident: Ident,
    generics: Generics,
    sig: FnSig,
    contract: Option<Box<FnContract>>,
    define_opaque: Option<ThinVec<[NodeId, Path]>>,
    body: Option<Box<Block>>,
    eii_impl: Option<Box<EiiImpl>>,
}

export interface Item<K=ItemKind> {
    attrs: AttrVec,
    id: NodeId,
    span: Span,
    vis: Visibility,
    kind: K,
    tokens: Option<LazyTokenStream>,
}

export interface ModSpans {
    inner_span: Span,
    inject_use_span: Span,
}

export interface Crate {
    id: NodeId,
    attrs: AttrVec,
    items: ThinVec<Box<Item>>,
    spans: ModSpans,
    is_placeholder: bool,
}

export class Crate {
    constructor(fields: Crate) { Object.assign(this, fields); }
}
