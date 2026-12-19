import { abi, Signedness, mir, Ty, Base, OperandRef, OperandRefBuilder, OperandValue, PlaceRef, base, Bx, SBuilder, OverflowOp, overflowing_to_wrapping } from "../../../../src/codegen";

export class FunctionCx<tcx> extends Base<tcx> {
    codegen_rvalue(bx: Bx, dest: PlaceRef, rvalue: mir.Rvalue<tcx>) {
        let self = this;
        rvalue = mir.check(rvalue);
        switch (rvalue.tag) {
            case mir.Rvalue.Use: {
                let operand = rvalue.operand;
                let cg_operand = self.codegen_operand(bx, operand);
                cg_operand.store_with_annotation(bx, dest);
                break;
            }
            default: {
                let temp = self.codegen_rvalue_operand(bx, rvalue);
                temp.store_with_annotation(bx, dest);
            }
        }
    }

    cast_immediate(bx: Bx, imm: Bx.Value, from_scalar: abi.Scalar, from_backend_ty: Bx.Type, to_scalar: abi.Scalar, to_backend_ty: Bx.Type): Bx.Value {
        if (imm.ty !== from_backend_ty) throw TypeError();
        if (from_scalar.primitive().integer() && to_scalar.primitive().integer()) {
            let signedness = from_scalar.signedness();
            imm = bx.intcast(imm, to_backend_ty, signedness);
            return imm;
        }
        throw SyntaxError();
    }

    codegen_rvalue_operand(bx: Bx, rvalue: mir.Rvalue<tcx>): OperandRef {
        let self = this;
        rvalue = mir.check(rvalue);
        switch (rvalue.tag) {
            case mir.Rvalue.Cast: {
                let { operand: source, ty: mir_cast_ty } = rvalue;
                let operand = self.codegen_operand(bx, source);
                let cast = bx.cx().layout_of(mir_cast_ty);
                let imm = operand.immediate();
                let from_scalar = operand.layout.backend_repr();
                let from_backend_ty = bx.cx().immediate_backend_type(operand.layout);
                let to_backend_ty = bx.cx().immediate_backend_type(cast);
                let to_scalar = cast.backend_repr();
                let val = self.cast_immediate(bx, imm, from_scalar, from_backend_ty, to_scalar, to_backend_ty);
                return new OperandRef(OperandValue.Immediate(val), cast);
            }
            case mir.Rvalue.BinaryOp: {
                let { op: op_with_overflow, operands: [left, right] } = rvalue;
                let op = overflowing_to_wrapping(op_with_overflow);
                if (op !== null) {
                    let lhs = self.codegen_operand(bx, left);
                    let rhs = self.codegen_operand(bx, right);
                    let result = self.codegen_scalar_checked_binop(
                        bx.inner, op, lhs.immediate(), rhs.immediate(), lhs.layout,
                    );
                    let val_ty = mir.ty(op, bx.tcx(), lhs.layout.ty, rhs.layout.ty);
                    let operand_ty = Ty.new_tup(val_ty);
                    return new OperandRef(result, bx.cx().layout_of(operand_ty));
                }
                op = rvalue.op;
                let lhs = self.codegen_operand(bx, left);
                let rhs = self.codegen_operand(bx, right);
                let lhs_val = lhs.immediate();
                let rhs_val = rhs.immediate();
                let llresult = self.codegen_scalar_binop(
                    bx.inner, op, lhs_val, rhs_val, lhs.layout, rhs.layout,
                );
                return new OperandRef(OperandValue.Immediate(llresult), bx.cx().layout_of(mir.ty(op, bx.tcx(), lhs.layout.ty, rhs.layout.ty)));
            }
            case mir.Rvalue.UnaryOp: {
                let operand = self.codegen_operand(bx, rvalue.operand);
                let is_float = operand.layout.is_floating_point();
                switch (rvalue.op) {
                    case mir.UnOp.Not: {
                        let llval = bx.inner.not(operand.immediate());
                        return new OperandRef(OperandValue.Immediate(llval), operand.layout);
                    }
                    case mir.UnOp.Neg: {
                        let llval = is_float ? bx.inner.fneg(operand.immediate()) : bx.inner.neg(operand.immediate());
                        return new OperandRef(OperandValue.Immediate(llval), operand.layout);
                    }
                    default: throw SyntaxError("unary operand");
                }
            }
            case mir.Rvalue.Use: return self.codegen_operand(bx, rvalue.operand);
            case mir.Rvalue.Aggregate: {
                let fields = mir.fields(rvalue.operands);
                let layout = self.cx.layout_of("tuple");
                let builder = OperandRefBuilder.new(layout);
                let field_idx = 0;
                for (let field of fields) {
                    let op = self.codegen_operand(bx, field);
                    builder.insert_field(bx, field_idx++, op);
                }
                return builder.build(bx.cx());
            }
        }
    }

    codegen_scalar_binop(bx: SBuilder, op: mir.BinOp, lhs: Bx.Value, rhs: Bx.Value, lhs_ty: Ty<tcx>, rhs_ty: Ty<tcx>): Bx.Value {
        let is_float = lhs_ty.is_floating_point();
        let signedness = lhs_ty.signedness();
        switch (op) {
            case mir.BinOp.Add:
                if (is_float) { return bx.fadd(lhs, rhs); }
                return bx.add(lhs, rhs);
            case mir.BinOp.Sub:
                if (is_float) { return bx.fsub(lhs, rhs); }
                return bx.sub(lhs, rhs);
            case mir.BinOp.Mul:
                if (is_float) { return bx.fmul(lhs, rhs); }
                return bx.mul(lhs, rhs);
            case mir.BinOp.Div:
                if (is_float) { return bx.fdiv(lhs, rhs); }
                switch (signedness) {
                    case Signedness.Signed: return bx.sdiv(lhs, rhs);
                    case Signedness.Unsigned: return bx.udiv(lhs, rhs);
                }
            case mir.BinOp.Rem:
                if (is_float) { return bx.frem(lhs, rhs); }
                switch (signedness) {
                    case Signedness.Signed: return bx.srem(lhs, rhs);
                    case Signedness.Unsigned: return bx.urem(lhs, rhs);
                }
            case mir.BinOp.BitOr: return bx.or(lhs, rhs);
            case mir.BinOp.BitAnd: return bx.and(lhs, rhs);
            case mir.BinOp.BitXor: return bx.xor(lhs, rhs);
            case mir.BinOp.Shl: case mir.BinOp.ShlUnchecked:
                rhs = base.build_shift_expr_rhs(bx, lhs, rhs, op === mir.BinOp.ShlUnchecked);
                return bx.shl(lhs, rhs);
            case mir.BinOp.Shr: case mir.BinOp.ShrUnchecked:
                rhs = base.build_shift_expr_rhs(bx, lhs, rhs, op === mir.BinOp.ShrUnchecked);
                switch (signedness) {
                    case Signedness.Signed: return bx.ashr(lhs, rhs);
                    case Signedness.Unsigned: return bx.lshr(lhs, rhs);
                }
            case mir.BinOp.Ne: case mir.BinOp.Lt: case mir.BinOp.Gt: case mir.BinOp.Eq: case mir.BinOp.Le: case mir.BinOp.Ge:
                if (is_float) return bx.fcmp(base.bin_op_to_fcmp_predicate(op), lhs, rhs);
                return bx.icmp(base.bin_op_to_icmp_predicate(op, signedness), lhs, rhs);
            default: throw SyntaxError("scalar binop");
        }
    }

    codegen_scalar_checked_binop(bx: SBuilder, op: mir.BinOp, lhs: Bx.Value, rhs: Bx.Value, input_ty: Ty<tcx>): OperandValue {
        switch (op) {
            case mir.BinOp.Add: case mir.BinOp.Sub: case mir.BinOp.Mul: {
                let oop;
                switch (op) {
                    case mir.BinOp.Add: oop = OverflowOp.Add; break;
                    case mir.BinOp.Sub: oop = OverflowOp.Sub; break;
                    case mir.BinOp.Mul: oop = OverflowOp.Mul; break;
                }
                let [val, of] = bx.checked_binop(oop, input_ty, lhs, rhs);
                return OperandValue.Pair(val, of);
            }
            default: throw SyntaxError("checked binop");
        }
    }

}
