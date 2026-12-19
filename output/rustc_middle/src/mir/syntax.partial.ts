import { UnrollAttr, Span, Spanned, ThinVec, BasicBlock, Const, Local, List, UserTypeAnnotationIndex, IndexVec, FieldIdx, Option, Box, PlaceElem, arms } from "../../../../src/mir";

export type StatementKind<tcx> =
    | { tag: "Assign", data: Box<[Place<tcx>, Rvalue<tcx>]> }
    | { tag: "StorageLive", data: Local }
    | { tag: "StorageDead", data: Local };

export enum WithRetag { Yes, No }

export enum CallSource { OverloadedOperator, MatchCmp, Misc, Use, Normal }

export enum UnwindTerminateReason { Abi, InCleanup }

export type TerminatorKind<tcx> =
    | { tag: "Goto", target: BasicBlock, loop_hint_attrs: ThinVec<UnrollAttr> }
    | { tag: "Return" }
    | { tag: "Unreachable" }
    | { tag: "Call", func: Operand<tcx>, args: Box<[Spanned<Operand<tcx>>]>, destination: Place<tcx>, target: Option<BasicBlock>, unwind: UnwindAction, call_source: CallSource, fn_span: Span };

export type UnwindAction =
    | { tag: "Continue" }
    | { tag: "Unreachable" }
    | { tag: "Terminate", data: UnwindTerminateReason }
    | { tag: "Cleanup", data: BasicBlock };

export interface Place<tcx> {
    local: Local,
    projection: List<PlaceElem<tcx>>,
}

export type Operand<tcx> =
    | { tag: "Copy", data: Place<tcx> }
    | { tag: "Move", data: Place<tcx> }
    | { tag: "Constant", data: Box<ConstOperand<tcx>> };

export interface ConstOperand<tcx> {
    span: Span,
    user_ty: Option<UserTypeAnnotationIndex>,
    const_: Const<tcx>,
}

export type Rvalue<tcx> =
    | { tag: "Use", operand: Operand<tcx>, retag: WithRetag }
    | { tag: "BinaryOp", op: BinOp, operands: Box<[Operand<tcx>, Operand<tcx>]> }
    | { tag: "UnaryOp", op: UnOp, operand: Operand<tcx> }
    | { tag: "Aggregate", kind: Box<AggregateKind<tcx>>, operands: IndexVec<FieldIdx, Operand<tcx>> };

export type AggregateKind<tcx> =
    | { tag: "Tuple" };

export enum UnOp { Not, Neg, PtrMetadata }

export enum BinOp { Add, AddUnchecked, AddWithOverflow, Sub, SubUnchecked, SubWithOverflow, Mul, MulUnchecked, MulWithOverflow, Div, Rem, BitXor, BitAnd, BitOr, Shl, ShlUnchecked, Shr, ShrUnchecked, Eq, Lt, Le, Ne, Ge, Gt, Cmp, Offset }

export enum AssignOp { AddAssign, SubAssign, MulAssign, DivAssign, RemAssign, BitXorAssign, BitAndAssign, BitOrAssign, ShlAssign, ShrAssign }

export const from_assign_op = arms<AssignOp, BinOp>([
    [[AssignOp.AddAssign], BinOp.Add],
    [[AssignOp.SubAssign], BinOp.Sub],
    [[AssignOp.MulAssign], BinOp.Mul],
    [[AssignOp.DivAssign], BinOp.Div],
    [[AssignOp.RemAssign], BinOp.Rem],
    [[AssignOp.BitXorAssign], BinOp.BitXor],
    [[AssignOp.BitAndAssign], BinOp.BitAnd],
    [[AssignOp.BitOrAssign], BinOp.BitOr],
    [[AssignOp.ShlAssign], BinOp.Shl],
    [[AssignOp.ShrAssign], BinOp.Shr],
]);
