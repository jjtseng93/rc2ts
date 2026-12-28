import { FloatTyImpl, IntTyImpl, Movability, Mutability, UintTyImpl, Pu128, AttrId, ByteSymbol, ErrorGuaranteed, Ident, Span, Spanned, Symbol, ThinVec, Vec, thin_vec, FormatArgs,
    unit, variant, operand, closure, arg, ret, marked, Variant, entry, inner, triple, assign, tuple, tyPath, tyUnit, parent, local, decl, init, wild, binding, cases, arms,
    GenericParamKind, GenericBounds, WherePredicateKind, dual, call, unary, mac, lit, fmt, expr, Pair, pair, scalar,
    Box, Option, bool, usize, u8, GenericArgs, RestrictionKind, LazyTokenStream, DUMMY_NODE_ID, NodeId } from "../../../src/ast";
import { CommentKind, Delimiter, Lit } from "./token.partial";
import { DelimSpan, TokenStream } from "./tokenstream.partial";
import { ExprPrecedence, Fixity } from "./util/parser.partial";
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
    Let: local<Box<Local>>()("Let"),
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

export enum BinOpKind {
    Add,
    Sub,
    Mul,
    Div,
    Rem,
    And,
    Or,
    BitXor,
    BitAnd,
    BitOr,
    Shl,
    Shr,
    Eq,
    Lt,
    Le,
    Ne,
    Ge,
    Gt,
}

export const bin_as_str = cases(BinOpKind, {
    "Add": "+",
    "Sub": "-",
    "Mul": "*",
    "Div": "/",
    "Rem": "%",
    "And": "&&",
    "Or": "||",
    "BitXor": "^",
    "BitAnd": "&",
    "BitOr": "|",
    "Shl": "<<",
    "Shr": ">>",
    "Eq": "==",
    "Lt": "<",
    "Le": "<=",
    "Ne": "!=",
    "Ge": ">=",
    "Gt": ">",
});

export const bin_name = cases(BinOpKind, {
    "Add": "addition",
    "Sub": "subtraction",
    "Mul": "multiplication",
    "Div": "division",
    "Rem": "remainder",
    "And": "and",
    "Or": "or",
    "BitXor": "bitwise-xor",
    "BitAnd": "bitwise-and",
    "BitOr": "bitwise-or",
    "Shl": "shift-left",
    "Shr": "shift-right",
    "Eq": "equals",
    "Lt": "less-than",
    "Le": "less-than or equals",
    "Ne": "not-equal",
    "Ge": "more-than or equals",
    "Gt": "more-than",
});

let precedence: (self: BinOpKind) => ExprPrecedence;
export const bin_precedence = (self: BinOpKind) => (precedence ??= cases(BinOpKind, {
        "Mul|Div|Rem": ExprPrecedence.Product,
        "Add|Sub": ExprPrecedence.Sum,
        "Shl|Shr": ExprPrecedence.Shift,
        "BitAnd": ExprPrecedence.BitAnd,
        "BitXor": ExprPrecedence.BitXor,
        "BitOr": ExprPrecedence.BitOr,
        "Lt|Gt|Le|Ge|Eq|Ne": ExprPrecedence.Compare,
        "And": ExprPrecedence.LAnd,
        "Or": ExprPrecedence.LOr,
}))(self);

let fixity: (self: BinOpKind) => Fixity;
export const bin_fixity = (self: BinOpKind) => (fixity ??= cases(BinOpKind, {
        "Eq|Ne|Lt|Le|Gt|Ge": Fixity.None,
        "Add|Sub|Mul|Div|Rem|And|Or|BitXor|BitAnd|BitOr|Shl|Shr": Fixity.Left,
}))(self);

export const bin_is_comparison = cases(BinOpKind, {
    "Eq|Ne|Lt|Le|Gt|Ge": true,
    "Add|Sub|Mul|Div|Rem|And|Or|BitXor|BitAnd|BitOr|Shl|Shr": false,
});

export type BinOp = Spanned<BinOpKind>;

export enum AssignOpKind {
    AddAssign,
    SubAssign,
    MulAssign,
    DivAssign,
    RemAssign,
    BitXorAssign,
    BitAndAssign,
    BitOrAssign,
    ShlAssign,
    ShrAssign,
}

export const assign_as_str = cases(AssignOpKind, {
    "AddAssign": "+=",
    "SubAssign": "-=",
    "MulAssign": "*=",
    "DivAssign": "/=",
    "RemAssign": "%=",
    "BitXorAssign": "^=",
    "BitAndAssign": "&=",
    "BitOrAssign": "|=",
    "ShlAssign": "<<=",
    "ShrAssign": ">>=",
});

export type AssignOp = Spanned<AssignOpKind>;

export const from_assign = arms([
    [[AssignOpKind.AddAssign], BinOpKind.Add],
    [[AssignOpKind.SubAssign], BinOpKind.Sub],
    [[AssignOpKind.MulAssign], BinOpKind.Mul],
    [[AssignOpKind.DivAssign], BinOpKind.Div],
    [[AssignOpKind.RemAssign], BinOpKind.Rem],
    [[AssignOpKind.BitXorAssign], BinOpKind.BitXor],
    [[AssignOpKind.BitAndAssign], BinOpKind.BitAnd],
    [[AssignOpKind.BitOrAssign], BinOpKind.BitOr],
    [[AssignOpKind.ShlAssign], BinOpKind.Shl],
    [[AssignOpKind.ShrAssign], BinOpKind.Shr],
]);

export type BindingMode = Mutability;
export const BindingMode = {
    NONE: Mutability.Not,
    MUT: Mutability.Mut,
};

export type LitIntType = Option<Symbol>;
export const LitIntType = {
    Signed: IntTyImpl.name_str,
    Unsigned: UintTyImpl.name_str,
    Unsuffixed: null,
};

export type LitFloatType = Option<Symbol>;
export const LitFloatType = {
    Suffixed: FloatTyImpl.name_str,
    Unsuffixed: null,
};

export const PatKind = {
    Wild: wild("Wild"),
    Ident: binding<BindingMode, Ident, Option<Box<Pat>>>()("Ident"),
};
export type PatKind = Variant<typeof PatKind>;

export const LocalKind = {
    Decl: decl("Decl"),
    Init: init<Box<Expr>>()("Init"),
};
export type LocalKind = Variant<typeof LocalKind>;

class Normal {
    readonly second = null;
    constructor(readonly first: Box<NormalAttr>) {}
}
export type AttrKind = Pair<CommentKind, Symbol> | Normal;
export const AttrKind = { Normal: (first: Box<NormalAttr>) => new Normal(first), DocComment: pair<CommentKind, Symbol>() };

export const AttrArgs = {
    Empty: unit("Empty"),
    Delimited: variant<DelimArgs>()("Delimited"),
};
export type AttrArgs = Variant<typeof AttrArgs>;

export const LitKind = {
    Str: scalar<Symbol, StrStyle>()("Str"),
    ByteStr: scalar<ByteSymbol, StrStyle>()("ByteStr"),
    Int: scalar<Pu128, LitIntType>()("Int"),
    Float: scalar<Symbol, LitFloatType>()("Float"),
    Bool: scalar<bool>()("Bool"),
};
export type LitKind = Variant<typeof LitKind>;

export const ExprKind = {
    Array: variant<ThinVec<Box<Expr>>>()("Array"),
    Call: call<Box<Expr>, ThinVec<Box<Expr>>>()("Call"),
    MethodCall: variant<Box<MethodCall>>()("MethodCall"),
    Tup: tuple<ThinVec<Box<Expr>>>()("Tup"),
    Binary: triple<BinOp, Box<Expr>, Box<Expr>>()("Binary"),
    Unary: unary<UnOp, Box<Expr>>()("Unary"),
    Lit: lit<Lit>()("Lit"),
    Closure: closure<Box<Closure>>()("Closure"),
    Block: dual<Box<Block>, Option<Label>>()("Block"),
    Assign: assign<Box<Expr>, Box<Expr>, Span>()("Assign"),
    AssignOp: triple<AssignOp, Box<Expr>, Box<Expr>>()("AssignOp"),
    Path: dual<Option<Box<QSelf>>, Path>()("Path"),
    MacCall: mac<Box<MacCall>>()("MacCall"),
    Paren: inner<Box<Expr>>()("Paren"),
    FormatArgs: fmt<Box<FormatArgs>>()("FormatArgs"),
    Err: operand<ErrorGuaranteed>()("Err"),
};
export type ExprKind = Variant<typeof ExprKind>;

export const TyKind = {
    FnPtr: arg<Box<FnPtrTy>>()("FnPtr"),
    UnsafeBinder: arg<Box<UnsafeBinderTy>>()("UnsafeBinder"),
    Never: tyUnit("Never"),
    Tup: arg<ThinVec<Box<Ty>>>()("Tup"),
    Path: tyPath<Option<Box<QSelf>>, Path>()("Path"),
    Paren: parent<Box<Ty>>()("Paren"),
    Infer: tyUnit("Infer"),
};
export type TyKind = Variant<typeof TyKind>;

export const ItemKind = {
    Fn: entry<Box<Fn>>()("Fn"),
    TestBinderConstraints: entry<Box<TestBinderConstraints>>()("TestBinderConstraints"),
};
export type ItemKind = Variant<typeof ItemKind>;

class ExplicitAbi { readonly tag = "Explicit"; constructor(readonly first: StrLit, readonly second: Span) {} }
const abiKinds = {
    None: { tag: "None" as const },
    Implicit: marked<Span>()("Implicit"),
    Explicit: (first: StrLit, second: Span) => new ExplicitAbi(first, second),
};
export type Extern = Variant<typeof abiKinds>;
export const Extern = { ...abiKinds,
    from_abi(abi: Option<StrLit>, span: Span): Extern {
        return abi !== null ? Extern.Explicit(abi, span) : Extern.Implicit(span);
    }
};

export interface AttrItem {
    unsafety: Safety,
    path: Path,
    args: AttrArgs,
    span: Span,
}

export interface NormalAttr {
    item: AttrItem,
    tokens: Option<LazyTokenStream>,
}

export const NormalAttr = {
    from_ident(ident: Ident): NormalAttr {
        return { item: { unsafety: Safety.Default, path: Path.from_ident(ident),
            args: AttrArgs.Empty, span: ident.span }, tokens: null };
    }
};

export enum AttrStyle {
    Outer,
    Inner,
}

export enum VisibilityKind {
    Public,
    Inherited,
}

export enum Defaultness {
    Implicit,
}

export type CaptureBy =
    { tag: "Value"; move_kw: Span }
    | { tag: "Ref" }
    | { tag: "Use"; use_kw: Span };

export type ClosureBinder =
    { tag: "NotPresent" }
    | { tag: "For"; span: Span; generic_params: ThinVec<GenericParam> };

export type TestBinderConstraint =
    { tag: "And"; items: ThinVec<TestBinderConstraint> }
    | { tag: "Or"; items: ThinVec<TestBinderConstraint> }
    | { tag: "Ambiguity"; span: Span }
    | { tag: "Lifetime"; lhs: Lifetime; rhs: Lifetime }
    | { tag: "PlaceholderOutlives"; lhs: Box<Ty>; rhs: Lifetime }
    | { tag: "AliasOutlives"; bound_type_constraint: TestBinderBoundTypeConstraint };

export class Closure {
    constructor(public binder: ClosureBinder, public capture_clause: CaptureBy, public constness: Const, public coroutine_marker: Option<CoroutineMarker>, public movability: Movability, public fn_decl: Box<FnDecl>, public body: Box<Expr>, public fn_decl_span: Span, public fn_arg_span: Span) {}
}

export interface Lifetime {
    id: NodeId,
    ident: Ident,
}

export interface TestBinderConstraints {
    generics: Generics,
    body: Box<TestBinderBody>,
}

export interface TestBinderBody {
    span: Span,
    items: Vec<TestBinderItem>,
}

export interface TestBinderRegionEquality {
    lhs: Lifetime,
    rhs: Lifetime,
}

export interface TestBinderForall {
    span: Span,
    generics: Generics,
    body: TestBinderBody,
    assert_on_exit: Option<ThinVec<TestBinderConstraint>>,
}

export interface TestBinderExists {
    span: Span,
    params: ThinVec<GenericParam>,
    body: TestBinderBody,
}

export interface TestBinderBoundTypeConstraint {
    span: Span,
    node_id: NodeId,
    params: ThinVec<GenericParam>,
    lhs: Box<Ty>,
    rhs: Lifetime,
}

export const TestBinderItem = {
    Forall: variant<TestBinderForall>()("Forall"),
    Exists: variant<TestBinderExists>()("Exists"),
    RegionEquality: variant<TestBinderRegionEquality>()("RegionEquality"),
    Constraint: variant<TestBinderConstraint>()("Constraint"),
    Predicate: variant<WherePredicate>()("Predicate"),
};
export type TestBinderItem = Variant<typeof TestBinderItem>;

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

export class Pat {
    constructor(public id: NodeId, public kind: PatKind, public span: Span) {}
}

export class Ty {
    constructor(public id: NodeId, public kind: TyKind, public span: Span) {}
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
