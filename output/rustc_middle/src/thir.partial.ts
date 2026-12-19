import { hir, ExprVec, StmtVec, IndexVec, UnrollAttr, HirId, Span, region, FnSig, Ty, FxIndexMap, ThinVec, CanonicalUserType, Option, Box, CanonicalUserTypeAnnotation, ty, Vec, BindingMode, Symbol, BinOp, UnOp, AssignOp, bool, Id } from "../../../src/thir";

export type ArmId = Id<"ArmId">;
export type BlockId = Id<"BlockId">;
export type ExprId = Id<"ExprId">;
export type StmtId = Id<"StmtId">;
export type ParamId = Id<"ParamId">;

export interface Thir<tcx> {
    body_type: BodyTy<tcx>,
    loop_hint_attrs: FxIndexMap<ExprId, ThinVec<UnrollAttr>>,
    arms: IndexVec<ArmId, Arm<tcx>>,
    blocks: IndexVec<BlockId, Block>,
    exprs: IndexVec<ExprId, Expr<tcx>>,
    stmts: IndexVec<StmtId, Stmt<tcx>>,
    params: IndexVec<ParamId, Param<tcx>>,
}

export const Thir = {
    new<tcx>(body_type: BodyTy<tcx>): Thir<tcx> {
        return {
            body_type,
            loop_hint_attrs: FxIndexMap.default(),
            arms: IndexVec.new(),
            blocks: IndexVec.new(),
            exprs: ExprVec.new(),
            stmts: StmtVec.new(),
            params: IndexVec.new(),
        };
    }
};

export type BodyTy<tcx> =
    | { tag: "Const", data: Ty<tcx> }
    | { tag: "Fn", data: FnSig<tcx> }
    | { tag: "GlobalAsm", data: Ty<tcx> };

export interface Param<tcx> {
    pat: Option<Box<Pat<tcx>>>,
    ty: Ty<tcx>,
    ty_span: Option<Span>,
    self_kind: Option<hir.ImplicitSelfKind>,
    hir_id: Option<HirId>,
}

export interface Block {
    targeted_by_break: bool,
    region_scope: region.Scope,
    span: Span,
    stmts: Box<[StmtId]>,
    expr: Option<ExprId>,
    safety_mode: BlockSafety,
}

export type BlockSafety =
    | { tag: "Safe" }
    | { tag: "BuiltinUnsafe" }
    | { tag: "ExplicitUnsafe", data: HirId };

export interface Stmt<tcx> {
    kind: StmtKind<tcx>,
}

export type StmtKind<tcx> =
    | { tag: "Expr", scope: region.Scope, expr: ExprId }
    | { tag: "Let", remainder_scope: region.Scope, init_scope: region.Scope, pattern: Box<Pat<tcx>>, initializer: Option<ExprId>, else_block: Option<BlockId>, hir_id: HirId, span: Span };

export type LocalVarId = HirId;

export interface Expr<tcx> {
    kind: ExprKind<tcx>,
    ty: Ty<tcx>,
    temp_scope_id: hir.ItemLocalId,
    span: Span,
}

export type ExprKind<tcx> =
    | { tag: "Scope", region_scope: region.Scope, hir_id: HirId, value: ExprId }
    | { tag: "If", if_then_scope: region.Scope, cond: ExprId, then: ExprId, else_opt: Option<ExprId> }
    | { tag: "Call", ty: Ty<tcx>, fun: ExprId, args: Box<[ExprId]>, from_hir_call: bool, fn_span: Span }
    | { tag: "Binary", op: BinOp, lhs: ExprId, rhs: ExprId }
    | { tag: "LogicalOp", op: LogicalOp, lhs: ExprId, rhs: ExprId }
    | { tag: "Unary", op: UnOp, arg: ExprId }
    | { tag: "Loop", body: ExprId }
    | { tag: "Block", block: BlockId }
    | { tag: "Assign", lhs: ExprId, rhs: ExprId }
    | { tag: "AssignOp", op: AssignOp, lhs: ExprId, rhs: ExprId }
    | { tag: "VarRef", id: LocalVarId }
    | { tag: "Break", label: region.Scope, value: Option<ExprId> }
    | { tag: "Continue", label: region.Scope }
    | { tag: "Return", value: Option<ExprId> }
    | { tag: "Tuple", fields: Box<[ExprId]> }
    | { tag: "Literal", lit: hir.Lit, neg: bool }
    | { tag: "ZstLiteral", user_ty: UserTy<tcx> };

type UserTy<tcx> = Option<Box<CanonicalUserType<tcx>>>;

export interface Arm<tcx> {
    pattern: Box<Pat<tcx>>,
    guard: Option<ExprId>,
    body: ExprId,
    hir_id: HirId,
    scope: region.Scope,
    span: Span,
}

export enum LogicalOp { And, Or }

export interface PatExtra<tcx> {
    expanded_const: Option<ty.AliasConstKind<tcx>>,
    expanded_const_value: Option<ty.Value<tcx>>,
    ascriptions: Vec<Ascription<tcx>>,
}

export interface Pat<tcx> {
    ty: Ty<tcx>,
    span: Span,
    extra: Option<Box<PatExtra<tcx>>>,
    kind: PatKind<tcx>,
}

export interface Ascription<tcx> {
    annotation: CanonicalUserTypeAnnotation<tcx>,
    variance: ty.Variance,
}

export type PatKind<tcx> =
    | { tag: "Missing" }
    | { tag: "Wild" }
    | { tag: "Binding", name: Symbol, mode: BindingMode, var: LocalVarId, ty: Ty<tcx>, subpattern: Option<Box<Pat<tcx>>>, is_primary: bool, is_shorthand: bool };
