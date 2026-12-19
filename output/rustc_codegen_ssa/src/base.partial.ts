import { Signedness, BinOp, IntPredicate, RealPredicate, Bx, Value, match, arms, common, bool } from "../../../src/codegen-base";

export const bin_op_to_icmp_predicate = match<IntPredicate>([
    [BinOp.Eq, null, IntPredicate.IntEQ],
    [BinOp.Ne, null, IntPredicate.IntNE],
    [BinOp.Lt, Signedness.Signed, IntPredicate.IntSLT],
    [BinOp.Lt, Signedness.Unsigned, IntPredicate.IntULT],
    [BinOp.Le, Signedness.Signed, IntPredicate.IntSLE],
    [BinOp.Le, Signedness.Unsigned, IntPredicate.IntULE],
    [BinOp.Gt, Signedness.Signed, IntPredicate.IntSGT],
    [BinOp.Gt, Signedness.Unsigned, IntPredicate.IntUGT],
    [BinOp.Ge, Signedness.Signed, IntPredicate.IntSGE],
    [BinOp.Ge, Signedness.Unsigned, IntPredicate.IntUGE],
]);

export const bin_op_to_fcmp_predicate = arms<BinOp, RealPredicate>([
    [[BinOp.Eq], RealPredicate.RealOEQ],
    [[BinOp.Ne], RealPredicate.RealUNE],
    [[BinOp.Lt], RealPredicate.RealOLT],
    [[BinOp.Le], RealPredicate.RealOLE],
    [[BinOp.Gt], RealPredicate.RealOGT],
    [[BinOp.Ge], RealPredicate.RealOGE],
]);

export function build_shift_expr_rhs(bx: Bx, lhs: Value, rhs: Value, is_unchecked: bool): Value {
    let rhs_llty = bx.val_ty(rhs);
    let lhs_llty = bx.val_ty(lhs);
    let mask = common.shift_mask_val(bx, lhs_llty, rhs_llty, false);
    if (!is_unchecked) rhs = bx.and(rhs, mask);
    let rhs_sz = bx.int_width(rhs_llty);
    let lhs_sz = bx.int_width(lhs_llty);
    if (lhs_sz < rhs_sz) {
        return is_unchecked ? bx.unchecked_utrunc(rhs, lhs_llty) : bx.trunc(rhs, lhs_llty);
    } else if (lhs_sz > rhs_sz) {
        if (lhs_sz > 256) throw Error();
        return bx.zext(rhs, lhs_llty);
    } else {
        return rhs;
    }
}
