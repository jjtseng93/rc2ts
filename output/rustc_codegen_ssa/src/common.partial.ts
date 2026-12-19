import type { Bx, Value, bool } from "../../../src/codegen-base";

export enum IntPredicate {
    IntEQ,
    IntNE,
    IntUGT,
    IntUGE,
    IntULT,
    IntULE,
    IntSGT,
    IntSGE,
    IntSLT,
    IntSLE,
}

export enum RealPredicate {
    RealPredicateFalse,
    RealOEQ,
    RealOGT,
    RealOGE,
    RealOLT,
    RealOLE,
    RealONE,
    RealORD,
    RealUNO,
    RealUEQ,
    RealUGT,
    RealUGE,
    RealULT,
    RealULE,
    RealUNE,
    RealPredicateTrue,
}

export function shift_mask_val(bx: Bx, llty: string, mask_llty: string, invert: bool): Value {
    let val = bx.int_width(llty) - 1;
    if (invert) return bx.const_int(mask_llty, ~val);
    return bx.const_uint(mask_llty, val);
}
