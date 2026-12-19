import { IndexVec, FieldIdx, TempLifetime, Span, LintLevel, BlockAnd, NeedsTemporary, BasicBlock, ExprId, Operand, Rvalue, LocalInfo, WithRetag, BinOp, AggregateKind, unpack, UnOp, CastKind, Place, Ty, scalarType, operand_ty, to_copy, AssertKind, wrapping_to_overflowing } from "../../../../../src/mir-builder";
import { Builder as Base } from "./as_place.partial";

export abstract class Builder<tcx> extends Base<tcx> {
    as_local_rvalue(block: BasicBlock, expr_id: ExprId): BlockAnd<Rvalue<tcx>> {
        let self = this;
        return self.as_rvalue(block, self.local_temp_lifetime(), expr_id);
    }

    as_rvalue(block: BasicBlock, scope: TempLifetime, expr_id: ExprId): BlockAnd<Rvalue<tcx>> {
        let self = this;
        let expr = this.thir.exprs.get(expr_id);
        let expr_span = expr.span;
        let source_info = this.source_info(expr_span);
        switch (expr.kind.tag) {
            case "Scope": {
                let {region_scope, hir_id, value} = expr.kind;
                let region = {region_scope, source_info};
                return this.in_rvalue_scope(region, LintLevel.Explicit(hir_id), () => {
                    this.push_coverage_point_for_expr(block, source_info, hir_id);
                    return this.as_rvalue(block, scope, value);
                });
            }
            case "Binary": {
                let {op, lhs, rhs} = expr.kind;
                let left = unpack(b => block = b, this.as_operand(block, scope, lhs, LocalInfo.Boring, NeedsTemporary.Maybe));
                let right = unpack(b => block = b, this.as_operand(block, scope, rhs, LocalInfo.Boring, NeedsTemporary.No));
                return this.build_binary_op(block, op, expr_span, expr.ty, left, right);
            }
            case "Unary": {
                let {op, arg} = expr.kind;
                let value = unpack(b => block = b, this.as_operand(block, scope, arg, LocalInfo.Boring, NeedsTemporary.No));
                if (this.check_overflow && op === UnOp.Neg && scalarType(expr.ty).signed()) {
                    let bool_ty = "bool";
                    let minval = this.minval_literal(expr_span, expr.ty);
                    let is_min = this.temp(bool_ty, expr_span);
                    this.cfg.push_assign(block, source_info, is_min, Rvalue.BinaryOp(BinOp.Eq, [to_copy(value), minval]));
                    block = this.assert(block, Operand.Move(is_min), false, AssertKind.OverflowNeg(to_copy(value)), expr_span);
                }
                return BlockAnd.and(block, Rvalue.UnaryOp(op, value));
            }
            case "Tuple": {
                let fields = new IndexVec<FieldIdx, Operand<tcx>>();
                for (let f of expr.kind.fields) {
                    this.record_tuple_borrow(expr.ty, f);
                    fields.push(unpack(b => block = b, this.as_operand(block, scope, f, LocalInfo.Boring, NeedsTemporary.Maybe)));
                }
                return BlockAnd.and(block, Rvalue.Aggregate(AggregateKind.Tuple, fields));
            }
            case "Literal": case "ZstLiteral": {
                let constant = this.as_constant(expr);
                return BlockAnd.and(block, Rvalue.Use(Operand.Constant(constant), WithRetag.Yes));
            }
            case "Block": case "If": case "Loop": case "Break": case "Continue": case "Return": case "LogicalOp": case "Call": case "VarRef": {
                let operand = unpack(b => block = b, this.as_operand(block, scope, expr_id, LocalInfo.Boring, NeedsTemporary.No));
                return BlockAnd.and(block, Rvalue.Use(operand, WithRetag.Yes));
            }
            default: throw SyntaxError("unsupported rvalue");
        }
    }

    build_binary_op(block: BasicBlock, op: BinOp, span: Span, ty: string, lhs: Operand<tcx>, rhs: Operand<tcx>): BlockAnd<Rvalue<tcx>> {
        let self = this;
        let source_info = self.source_info(span);
        let bool_ty = "bool";
        let rvalue: Rvalue<tcx>;
        let integral = scalarType(ty).integer();
        if ((op === BinOp.Add || op === BinOp.Sub || op === BinOp.Mul) && self.check_overflow && integral) {
            let result_tup = Ty.new_tup(ty);
            let result_value = self.temp(result_tup, span);
            let op_with_overflow = wrapping_to_overflowing(op)!;
            self.cfg.push_assign(
                block, source_info, result_value, Rvalue.BinaryOp(op_with_overflow, [to_copy(lhs), to_copy(rhs)]),
            );
            let val_fld = 0;
            let of_fld = 1;
            let val = Place.field(result_value, val_fld, ty);
            let of = Place.field(result_value, of_fld, bool_ty);
            let err = AssertKind.Overflow(op, lhs, rhs);
            block = self.assert(block, Operand.Move(of), false, err, span);
            rvalue = Rvalue.Use(Operand.Move(val), WithRetag.Yes);
        } else if ((op === BinOp.Shl || op === BinOp.Shr) && self.check_overflow && integral) {
            let lhs_size = scalarType(ty).width;
            let rhs_ty = operand_ty(rhs, self.local_decls);
            let rhs_size = scalarType(rhs_ty);
            let unsigned_rhs = to_copy(rhs), unsigned_ty = rhs_ty;
            if (rhs_size.signed()) {
                let uint_ty = Ty.new_uint(rhs_ty);
                let rhs_temp = self.temp(uint_ty, span);
                self.cfg.push_assign(block, source_info, rhs_temp, Rvalue.Cast(CastKind.IntToInt, to_copy(rhs), uint_ty));
                unsigned_rhs = Operand.Move(rhs_temp);
                unsigned_ty = uint_ty;
            }
            let lhs_bits = Operand.const_from_scalar(unsigned_ty, lhs_size, span);
            let inbounds = self.temp(bool_ty, span);
            self.cfg.push_assign(block, source_info, inbounds, Rvalue.BinaryOp(BinOp.Lt, [unsigned_rhs, lhs_bits]));
            let overflow_err = AssertKind.Overflow(op, to_copy(lhs), to_copy(rhs));
            block = self.assert(block, Operand.Move(inbounds), true, overflow_err, span);
            rvalue = Rvalue.BinaryOp(op, [lhs, rhs]);
        } else if ((op === BinOp.Div || op === BinOp.Rem) && integral) {
            let zero_err = op === BinOp.Div ? AssertKind.DivisionByZero(to_copy(lhs)) : AssertKind.RemainderByZero(to_copy(lhs));
            let overflow_err = AssertKind.Overflow(op, to_copy(lhs), to_copy(rhs));
            let is_zero = self.temp(bool_ty, span);
            let zero = self.zero_literal(span, ty);
            self.cfg.push_assign(block, source_info, is_zero, Rvalue.BinaryOp(BinOp.Eq, [to_copy(rhs), zero]));
            block = self.assert(block, Operand.Move(is_zero), false, zero_err, span);
            if (scalarType(ty).signed()) {
                let neg_1 = self.neg_1_literal(span, ty);
                let min = self.minval_literal(span, ty);
                let is_neg_1 = self.temp(bool_ty, span);
                let is_min = self.temp(bool_ty, span);
                let of = self.temp(bool_ty, span);
                self.cfg.push_assign(block, source_info, is_neg_1, Rvalue.BinaryOp(BinOp.Eq, [to_copy(rhs), neg_1]));
                self.cfg.push_assign(block, source_info, is_min, Rvalue.BinaryOp(BinOp.Eq, [to_copy(lhs), min]));
                self.cfg.push_assign(block, source_info, of, Rvalue.BinaryOp(BinOp.BitAnd, [Operand.Move(is_neg_1), Operand.Move(is_min)]));
                block = self.assert(block, Operand.Move(of), false, overflow_err, span);
            }
            rvalue = Rvalue.BinaryOp(op, [lhs, rhs]);
        } else {
            rvalue = Rvalue.BinaryOp(op, [lhs, rhs]);
        }
        return BlockAnd.and(block, rvalue);
    }

}
