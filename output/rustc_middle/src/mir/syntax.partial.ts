import { UnrollAttr, Span, Spanned, ThinVec, BasicBlock, Const, Local, List, UserTypeAnnotationIndex, Option, Box, PlaceElem } from "../../../../src/mir";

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
