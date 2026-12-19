import { LangItem, BinOp, BasicBlock, Operand, TerminatorKind, SwitchTargets, ThinVec, match, Overflow, OverflowNeg, DivisionByZero, RemainderByZero } from "../../../../src/mir-terminator";

export const panic_function = match<LangItem>([
    [Overflow(BinOp.Add), LangItem.PanicAddOverflow],
    [Overflow(BinOp.Sub), LangItem.PanicSubOverflow],
    [Overflow(BinOp.Mul), LangItem.PanicMulOverflow],
    [Overflow(BinOp.Div), LangItem.PanicDivOverflow],
    [Overflow(BinOp.Rem), LangItem.PanicRemOverflow],
    [OverflowNeg, LangItem.PanicNegOverflow],
    [Overflow(BinOp.Shr), LangItem.PanicShrOverflow],
    [Overflow(BinOp.Shl), LangItem.PanicShlOverflow],
    [DivisionByZero, LangItem.PanicDivZero],
    [RemainderByZero, LangItem.PanicRemZero],
]);

export const fmt_assert_args = match<string>([
    [OverflowNeg, "\"attempt to negate `{{}}`, which would overflow\", {op:?}"],
    [DivisionByZero, "\"attempt to divide `{{}}` by zero\", {op:?}"],
    [RemainderByZero, "\"attempt to calculate the remainder of `{{}}` with a divisor of zero\", {op:?}"],
    [Overflow(BinOp.Add), "\"attempt to compute `{{}} + {{}}`, which would overflow\", {l:?}, {r:?}"],
    [Overflow(BinOp.Sub), "\"attempt to compute `{{}} - {{}}`, which would overflow\", {l:?}, {r:?}"],
    [Overflow(BinOp.Mul), "\"attempt to compute `{{}} * {{}}`, which would overflow\", {l:?}, {r:?}"],
    [Overflow(BinOp.Div), "\"attempt to compute `{{}} / {{}}`, which would overflow\", {l:?}, {r:?}"],
    [Overflow(BinOp.Rem), "\"attempt to compute the remainder of `{{}} % {{}}`, which would overflow\", {l:?}, {r:?}"],
    [Overflow(BinOp.Shr), "\"attempt to shift right by `{{}}`, which would overflow\", {r:?}"],
    [Overflow(BinOp.Shl), "\"attempt to shift left by `{{}}`, which would overflow\", {r:?}"],
]);

export function if_<tcx>(cond: Operand<tcx>, t: BasicBlock, f: BasicBlock): TerminatorKind<tcx> {
    return TerminatorKind.SwitchInt({ discr: cond, targets: SwitchTargets.static_if(0, f, t) });
}

export function goto<tcx>(target: BasicBlock): TerminatorKind<tcx> {
    return TerminatorKind.Goto({ target, loop_hint_attrs: ThinVec.new() });
}
