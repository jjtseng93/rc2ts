import { Float, BinOp, UnOp, InterpResult, TyAndLayout, ScalarInt, ImmTy, is_overflowing, i128, u128, bool, match, TypeContext } from "../../../../src/const-scalar";

const { Eq, Ne, Lt, Le, Gt, Ge, BitAnd, BitOr, BitXor, Shl, Shr, Add, Sub, Mul, AddWithOverflow, SubWithOverflow, MulWithOverflow, Div, Rem } = BinOp;

export class InterpCx {
    readonly tcx = new TypeContext();
    binary_bool_op(bin_op: BinOp, l: bool, r: bool): ImmTy {
        let self = this;
        let res = match(bin_op, [
            Eq, l == r,
            Ne, l != r,
            Lt, +l < +r,
            Le, +l <= +r,
            Gt, +l > +r,
            Ge, +l >= +r,
            BitAnd, l && r,
            BitOr, l || r,
            BitXor, l !== r,
        ]);
        return ImmTy.from_bool(res, self.tcx);
    }

    binary_float_op<F extends Float>(bin_op: BinOp, layout: TyAndLayout, l: F, r: F): ImmTy {
        let self = this;
        let adjust_nan = (f: Float) => self.tcx.adjust_nan(f, [l, r]);
        return match(bin_op, [
            Eq, ImmTy.from_bool(l == r, self.tcx),
            Ne, ImmTy.from_bool(l != r, self.tcx),
            Lt, ImmTy.from_bool(l < r, self.tcx),
            Le, ImmTy.from_bool(l <= r, self.tcx),
            Gt, ImmTy.from_bool(l > r, self.tcx),
            Ge, ImmTy.from_bool(l >= r, self.tcx),
            Add, ImmTy.from_scalar(adjust_nan(l + r), layout),
            Sub, ImmTy.from_scalar(adjust_nan(l - r), layout),
            Mul, ImmTy.from_scalar(adjust_nan(l * r), layout),
            Div, ImmTy.from_scalar(adjust_nan(l / r), layout),
            Rem, ImmTy.from_scalar(adjust_nan(l % r), layout),
        ]);
    }

    binary_int_op(bin_op: BinOp, left: ImmTy, right: ImmTy): InterpResult<ImmTy> {
        let self = this;
        let l = left.to_scalar_int();
        let r = right.to_scalar_int();
        let l_signed = () => l.to_int(left.layout.size);
        let l_unsigned = () => l.to_uint(left.layout.size);
        let r_signed = () => r.to_int(right.layout.size);
        let r_unsigned = () => r.to_uint(right.layout.size);
        let with_overflow = is_overflowing(bin_op);
        if (bin_op === Shl || bin_op === Shr) {
            let l_bits = left.layout.size.bits();
            let shift_amount;
            if (right.layout.backend_repr.signedness().is_signed()) {
                let shift = r_signed();
                let rem = i128.rem_euclid(shift, BigInt(l_bits));
                shift_amount = rem;
            } else {
                let shift = r_unsigned();
                let rem = u128.rem_euclid(shift, BigInt(l_bits));
                shift_amount = rem;
            }
            let result;
            if (left.layout.backend_repr.signedness().is_signed()) {
                let l = l_signed();
                let shifted = bin_op === Shl ? i128.checked_shl(l, shift_amount) : i128.checked_shr(l, shift_amount);
                result = ScalarInt.truncate_from_int(shifted, left.layout.size)[0];
            } else {
                let l = l_unsigned();
                let shifted = bin_op === Shl ? u128.checked_shl(l, shift_amount) : u128.checked_shr(l, shift_amount);
                result = ScalarInt.truncate_from_uint(shifted, left.layout.size)[0];
            }
            return ImmTy.from_scalar_int(result, left.layout);
        }
        let size = left.layout.size;
        if (left.layout.backend_repr.signedness().is_signed()) {
            let op = match(bin_op, [
                Lt, i128.lt, Le, i128.le, Gt, i128.gt, Ge, i128.ge
            ], null);
            if (op) return ImmTy.from_bool(op.compare(l_signed(), r_signed()), self.tcx);
            if ((bin_op === Div || bin_op === Rem) && r.is_null()) return null;
            op = match(bin_op, [
                Div, i128.overflowing_div, Rem, i128.overflowing_rem,
                [Add, AddWithOverflow], i128.overflowing_add,
                [Sub, SubWithOverflow], i128.overflowing_sub,
                [Mul, MulWithOverflow], i128.overflowing_mul
            ], null);
            if (op) {
                let l = l_signed();
                let r = r_signed();
                if (bin_op === Rem || bin_op === Div) {
                    if (l === size.signed_int_min() && r === -1n) return null;
                }
                let [value, oflo] = op.apply(l, r);
                let [result, lossy] = ScalarInt.truncate_from_int(value, left.layout.size);
                let overflow = oflo || lossy;
                let res = ImmTy.from_scalar_int(result, left.layout);
                if (with_overflow) {
                    let flag = ImmTy.from_bool(overflow, self.tcx);
                    return ImmTy.from_pair(res, flag);
                } else {
                    return res;
                }
            }
        }
        {
            let l = l_unsigned();
            let r = r_unsigned();
            switch (bin_op) {
                case Eq: return ImmTy.from_bool(l == r, self.tcx);
                case Ne: return ImmTy.from_bool(l != r, self.tcx);
                case Lt: return ImmTy.from_bool(l < r, self.tcx);
                case Le: return ImmTy.from_bool(l <= r, self.tcx);
                case Gt: return ImmTy.from_bool(l > r, self.tcx);
                case Ge: return ImmTy.from_bool(l >= r, self.tcx);
                case BitOr: return ImmTy.from_uint(l | r, left.layout);
                case BitAnd: return ImmTy.from_uint(l & r, left.layout);
                case BitXor: return ImmTy.from_uint(l ^ r, left.layout);
            }
            let op = match(bin_op, [
                [Add, AddWithOverflow], u128.overflowing_add,
                [Sub, SubWithOverflow], u128.overflowing_sub,
                [Mul, MulWithOverflow], u128.overflowing_mul,
                Div, u128.overflowing_div, Rem, u128.overflowing_rem
            ]);
            if ((bin_op === Div || bin_op === Rem) && r === 0n) return null;
            let [value, oflo] = op.apply(l, r);
            let [result, lossy] = ScalarInt.truncate_from_uint(value, left.layout.size);
            let overflow = oflo || lossy;
            let res = ImmTy.from_scalar_int(result, left.layout);
            if (with_overflow) {
                let flag = ImmTy.from_bool(overflow, self.tcx);
                return ImmTy.from_pair(res, flag);
            } else {
                return res;
            }
        }
    }

    binary_op(bin_op: BinOp, left: ImmTy, right: ImmTy): InterpResult<ImmTy> {
        let self = this;
        switch (left.layout.ty.tag) {
            case "Bool": {
                let left_scalar = left.to_scalar();
                let right_scalar = right.to_scalar();
                return self.binary_bool_op(bin_op, left_scalar.to_bool(), right_scalar.to_bool());
            }
            case "Float": {
                let layout = left.layout;
                let left_scalar = left.to_scalar();
                let right_scalar = right.to_scalar();
                switch (layout.size.bits()) {
                    case 32: return self.binary_float_op(bin_op, layout, left_scalar.to_f32(), right_scalar.to_f32());
                    case 64: return self.binary_float_op(bin_op, layout, left_scalar.to_f64(), right_scalar.to_f64());
                }
                return null;
            }
            default: if (left.layout.ty.integer()) return self.binary_int_op(bin_op, left, right);
        }
        return null;
    }

    unary_op(un_op: UnOp, val: ImmTy): ImmTy {
        let self = this;
        let layout = val.layout;
        switch (layout.ty.tag) {
            case "Bool": {
                let value = val.to_scalar().to_bool();
                let res = !value;
                return ImmTy.from_bool(res, self.tcx);
            }
            case "Float": {
                let value = val.to_scalar();
                let res = layout.size.bits() === 32 ? -value.to_f32() : -value.to_f64();
                return ImmTy.from_scalar(res, layout);
            }
            case "Int": {
                let value = val.to_scalar().to_int(layout.size);
                let res = un_op === UnOp.Not ? ~value : i128.wrapping_neg(value);
                res = ScalarInt.truncate_from_int(res, layout.size)[0];
                return ImmTy.from_scalar_int(res, layout);
            }
            case "Uint": {
                let value = val.to_scalar().to_uint(layout.size);
                let res = ~value;
                res = ScalarInt.truncate_from_uint(res, layout.size)[0];
                return ImmTy.from_scalar_int(res, layout);
            }
            default: throw TypeError();
        }
    }

}
