import { LangItem, BinOp, match, Overflow, OverflowNeg, DivisionByZero, RemainderByZero } from "../../../../src/mir-terminator";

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
