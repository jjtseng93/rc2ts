import { hir, $hir, IntTy, FloatTy, UintTy, sym, Self, Label, LitKind, AssignOp, BinOp, BindingMode, UnOp, HirId, OwnerId, LocalDefId, DUMMY_SP, Ident, Span, Spanned, Res, usize, ParamName, GenericParamKind, WherePredicateKind, GenericArg, AssocItemConstraint, Option, bool, None, Enum, Kind as K, one, unit } from "../../../src/hir";

export interface Path<hir,R=Res> {
    span: Span,
    res: R,
    segments: $hir<[PathSegment<hir>]>,
}

export interface PathSegment<hir> {
    ident: Ident,
    hir_id: HirId,
    res: Res,
    args: Option<$hir<GenericArgs<hir>>>,
    infer_args: bool,
    delegation_child_segment: bool,
}

export const PathSegment = {
    new<hir>(ident: Ident, hir_id: HirId, res: Res): PathSegment<hir> {
        return {
            ident,
            hir_id,
            res,
            infer_args: true,
            args: None,
            delegation_child_segment: false,
        };
    },
    args<hir>(self: PathSegment<hir>): GenericArgs<hir> {
        return self.args ?? GenericArgs.NONE;
    }
};

export enum GenericArgsParentheses {
    No,
    ReturnTypeNotation,
    ParenSugar,
}


export interface GenericArgs<hir> {
    args: $hir<[GenericArg<hir>]>,
    constraints: $hir<[AssocItemConstraint<hir>]>,
    parenthesized: GenericArgsParentheses,
    span_ext: Span,
}

export const GenericArgs = {
    NONE: {
        args: [],
        constraints: [],
        parenthesized: GenericArgsParentheses.No,
        span_ext: DUMMY_SP,
    } as const
};

export interface GenericParam<hir> {
    hir_id: HirId,
    def_id: LocalDefId,
    name: ParamName,
    span: Span,
    pure_wrt_drop: bool,
    kind: GenericParamKind<hir>,
    colon_span: Option<Span>,
    source: GenericParamSource,
}

export enum GenericParamSource {
    Generics,
    Binder,
}


export interface GenericParamCount {
    lifetimes: usize,
    types: usize,
    consts: usize,
    infer: usize,
}

export interface Generics<hir> {
    params: $hir<[GenericParam<hir>]>,
    predicates: $hir<[WherePredicate<hir>]>,
    has_where_clause_predicates: bool,
    where_clause_span: Span,
    span: Span,
}

export const Generics = {
    empty<hir>(): $hir<Generics<hir>> {
        const NOPE: Generics<hir> = {
            params: [],
            predicates: [],
            has_where_clause_predicates: false,
            where_clause_span: DUMMY_SP,
            span: DUMMY_SP,
        };
        return NOPE;
    }
};

export interface WherePredicate<hir> {
    hir_id: HirId,
    span: Span,
    kind: $hir<WherePredicateKind<hir>>,
}

export interface Block<hir> {
    stmts: $hir<[Stmt<hir>]>,
    expr: Option<$hir<Expr<hir>>>,
    hir_id: HirId,
    rules: BlockCheckMode,
    span: Span,
    targeted_by_break: bool,
}

export interface Pat<hir> {
    hir_id: HirId,
    kind: PatKind<hir>,
    span: Span,
    default_binding_modes: bool,
}

export interface PatField<hir> {
    hir_id: HirId,
    ident: Ident,
    pat: $hir<Pat<hir>>,
    is_shorthand: bool,
    span: Span,
}

export const PatKind = {
    Missing: unit("Missing"),
    Wild: unit("Wild"),
    Binding: K.Binding<BindingMode, HirId, Ident, Option<$hir<Pat<hir>>>>(),
};
export type PatKind<hir> = Enum<typeof PatKind>;

export class Stmt<hir> {
    constructor(
        public hir_id: HirId,
        public kind: StmtKind<hir>,
        public span: Span,
    ) {}
}

export const StmtKind = {
    Let: K.Let<$hir<LetStmt<hir>>>(),
    Item: one<ItemId>()("Item"),
    Expr: K.Expr<$hir<Expr<hir>>>(),
    Semi: K.Semi<$hir<Expr<hir>>>(),
};
export type StmtKind<hir> = Enum<typeof StmtKind>;

export interface LetStmt<hir> {
    super_: Option<Span>,
    pat: $hir<Pat<hir>>,
    ty: Option<$hir<Ty<hir>>>,
    init: Option<$hir<Expr<hir>>>,
    els: Option<$hir<Block<hir>>>,
    hir_id: HirId,
    span: Span,
    source: LocalSource,
}

export enum LocalSource {
    Normal,
    AsyncFn,
    AwaitDesugar,
    AssignDesugar,
    Contract,
}


export interface ExprField<hir> {
    hir_id: HirId,
    ident: Ident,
    expr: $hir<Expr<hir>>,
    span: Span,
    is_shorthand: bool,
}

export const BlockCheckMode = {
    DefaultBlock: unit("DefaultBlock"),
    UnsafeBlock: K.UnsafeBlock<UnsafeSource>(),
};
export type BlockCheckMode = Enum<typeof BlockCheckMode>;

export enum UnsafeSource {
    CompilerGenerated,
    UserProvided,
}


export interface BodyId {
    hir_id: HirId,
}

export interface Body<hir> {
    params: $hir<[Param<hir>]>,
    value: $hir<Expr<hir>>,
}

export const Body = {
    id<hir>(self: Body<hir>): BodyId { return { hir_id: self.value.hir_id }; }
};

export type Lit = Spanned<LitKind>;

export interface Expr<hir> {
    hir_id: HirId,
    kind: ExprKind<hir>,
    span: Span,
}

export const ExprKind = {
    Array: one<$hir<[Expr<hir>]>>()("Array"),
    Call: K.Call<$hir<Expr<hir>>, $hir<[Expr<hir>]>>(),
    Tup: K.Tup<$hir<[Expr<hir>]>>(),
    Binary: K.Binary<BinOp, $hir<Expr<hir>>, $hir<Expr<hir>>>(),
    Unary: K.Unary<UnOp, $hir<Expr<hir>>>(),
    Lit: K.Lit<Lit>(),
    Block: K.Block<$hir<Block<hir>>, Option<Label>>(),
    Assign: K.Assign<$hir<Expr<hir>>, $hir<Expr<hir>>, Span>(),
    AssignOp: K.AssignOp<AssignOp, $hir<Expr<hir>>, $hir<Expr<hir>>>(),
    Path: K.Path<QPath<hir>>(),
};
export type ExprKind<hir> = Enum<typeof ExprKind>;

export const QPath = {
    Resolved: K.Resolved<Option<$hir<Ty<hir>>>, $hir<Path<hir>>>(),
    TypeRelative: K.TypeRelative<$hir<Ty<hir>>, $hir<PathSegment<hir>>>(),
};
export type QPath<hir> = Enum<typeof QPath>;

export interface Ty<hir,Unambig=void> {
    hir_id: HirId,
    span: Span,
    kind: TyKind<hir, Unambig>,
}

export const TyKind = {
    Tup: one<$hir<[Ty<hir>]>>()("Tup"),
    Path: K.Path<QPath<hir>>(),
    Infer: K.Infer(),
};
export type TyKind<hir,Unambig=void> = Enum<typeof TyKind>;

export interface Param<hir> {
    hir_id: HirId,
    pat: $hir<Pat<hir>>,
    ty_span: Span,
    span: Span,
}

export type PrimTy = string;
const ALL = [
    Self.Int(IntTy.I8),
    Self.Int(IntTy.I16),
    Self.Int(IntTy.I32),
    Self.Int(IntTy.I64),
    Self.Int(IntTy.I128),
    Self.Int(IntTy.Isize),
    Self.Uint(UintTy.U8),
    Self.Uint(UintTy.U16),
    Self.Uint(UintTy.U32),
    Self.Uint(UintTy.U64),
    Self.Uint(UintTy.U128),
    Self.Uint(UintTy.Usize),
    Self.Float(FloatTy.F16),
    Self.Float(FloatTy.F32),
    Self.Float(FloatTy.F64),
    Self.Float(FloatTy.F128),
    Self.Bool,
    Self.Char,
    Self.Str,
];

const names = new Map<string, PrimTy>([
    [sym.i8, Self.Int(IntTy.I8)],
    [sym.i16, Self.Int(IntTy.I16)],
    [sym.i32, Self.Int(IntTy.I32)],
    [sym.i64, Self.Int(IntTy.I64)],
    [sym.i128, Self.Int(IntTy.I128)],
    [sym.isize, Self.Int(IntTy.Isize)],
    [sym.u8, Self.Uint(UintTy.U8)],
    [sym.u16, Self.Uint(UintTy.U16)],
    [sym.u32, Self.Uint(UintTy.U32)],
    [sym.u64, Self.Uint(UintTy.U64)],
    [sym.u128, Self.Uint(UintTy.U128)],
    [sym.usize, Self.Uint(UintTy.Usize)],
    [sym.f16, Self.Float(FloatTy.F16)],
    [sym.f32, Self.Float(FloatTy.F32)],
    [sym.f64, Self.Float(FloatTy.F64)],
    [sym.f128, Self.Float(FloatTy.F128)],
    [sym.bool, Self.Bool],
    [sym.char, Self.Char],
    [sym.str, Self.Str],
]);

export const PrimTy = {
    ALL,
    from_name(name: string): Option<PrimTy> {
        return names.get(name) ?? None;
    },
};

export interface ItemId {
    owner_id: OwnerId,
}
