import type {methods} from "./projection";

// The panic checks are explicit MIR branches. Only the successful path
// reaches division, remainder or use of the checked result field.
export const negation="if this.check_overflow && op==UnOp::Neg && expr.ty.signedness().is_signed(){let bool_ty=this.tcx.types.bool;let minval=this.minval_literal(expr_span,expr.ty);let is_min=this.temp(bool_ty,expr_span);this.cfg.push_assign(block,source_info,is_min,Rvalue::BinaryOp(BinOp::Eq,Box::new((arg.to_copy(),minval))),);block=this.assert(block,Operand::Move(is_min),false,AssertKind::OverflowNeg(arg.to_copy()),expr_span,);}";
export const negationCase=`if (this.check_overflow && op === UnOp.Neg && scalarType(expr.ty).signed()) {
            let bool_ty = "bool";
            let minval = this.minval_literal(expr_span, expr.ty);
            let is_min = this.temp(bool_ty, expr_span);
            this.cfg.push_assign(block, source_info, is_min, Rvalue.BinaryOp(BinOp.Eq, [to_copy(value), minval]));
            block = this.assert(block, Operand.Move(is_min), false, AssertKind.OverflowNeg(to_copy(value)), expr_span);
        }`;

export function binaryMethod(method:ReturnType<typeof methods>){
  method("build_binary_op","(block: BasicBlock, op: BinOp, span: Span, ty: string, lhs: Operand<tcx>, rhs: Operand<tcx>): BlockAnd<Rvalue<tcx>>",[
    "let source_info=self.source_info(span);let bool_ty=self.tcx.types.bool;let rvalue=match op{",
    "BinOp::Add|BinOp::Sub|BinOp::Mul if self.check_overflow && ty.is_integral()=>{let result_tup=Ty::new_tup(self.tcx,&[ty,bool_ty]);let result_value=self.temp(result_tup,span);let op_with_overflow=op.wrapping_to_overflowing().unwrap();",
    "self.cfg.push_assign(block,source_info,result_value,Rvalue::BinaryOp(op_with_overflow,Box::new((lhs.to_copy(),rhs.to_copy()))),);",
    "let val_fld=FieldIdx::ZERO;let of_fld=FieldIdx::new(1);let tcx=self.tcx;let val=tcx.mk_place_field(result_value,val_fld,ty);let of=tcx.mk_place_field(result_value,of_fld,bool_ty);let err=AssertKind::Overflow(op,lhs,rhs);block=self.assert(block,Operand::Move(of),false,err,span);Rvalue::Use(Operand::Move(val),WithRetag::Yes)}",
    "BinOp::Shl|BinOp::Shr if self.check_overflow&&ty.is_integral()=>{let(lhs_size,_)=ty.int_size_and_signedness(self.tcx);",
    "let rhs_ty=rhs.ty(&self.local_decls,self.tcx);let(rhs_size,_)=rhs_ty.int_size_and_signedness(self.tcx);let(unsigned_rhs,unsigned_ty)=match rhs_ty.kind(){ty::Uint(_)=>(rhs.to_copy(),rhs_ty),ty::Int(int_width)=>{let uint_ty=Ty::new_uint(self.tcx,int_width.to_unsigned());let rhs_temp=self.temp(uint_ty,span);",
    "self.cfg.push_assign(block,source_info,rhs_temp,Rvalue::Cast(CastKind::IntToInt,rhs.to_copy(),uint_ty),);(Operand::Move(rhs_temp),uint_ty)}","};",
    "let lhs_bits=Operand::const_from_scalar(self.tcx,unsigned_ty,Scalar::from_uint(lhs_size.bits(),rhs_size),span,);let inbounds=self.temp(bool_ty,span);",
    "self.cfg.push_assign(block,source_info,inbounds,Rvalue::BinaryOp(BinOp::Lt,Box::new((unsigned_rhs,lhs_bits))),);let overflow_err=AssertKind::Overflow(op,lhs.to_copy(),rhs.to_copy());block=self.assert(block,Operand::Move(inbounds),true,overflow_err,span);Rvalue::BinaryOp(op,Box::new((lhs,rhs)))}",
    "BinOp::Div|BinOp::Rem if ty.is_integral()=>{let zero_err=if op==BinOp::Div{AssertKind::DivisionByZero(lhs.to_copy())}else{AssertKind::RemainderByZero(lhs.to_copy())};let overflow_err=AssertKind::Overflow(op,lhs.to_copy(),rhs.to_copy());let is_zero=self.temp(bool_ty,span);let zero=self.zero_literal(span,ty);",
    "self.cfg.push_assign(block,source_info,is_zero,Rvalue::BinaryOp(BinOp::Eq,Box::new((rhs.to_copy(),zero))),);block=self.assert(block,Operand::Move(is_zero),false,zero_err,span);",
    "if ty.signedness().is_signed(){let neg_1=self.neg_1_literal(span,ty);let min=self.minval_literal(span,ty);let is_neg_1=self.temp(bool_ty,span);let is_min=self.temp(bool_ty,span);let of=self.temp(bool_ty,span);",
    "self.cfg.push_assign(block,source_info,is_neg_1,Rvalue::BinaryOp(BinOp::Eq,Box::new((rhs.to_copy(),neg_1))),);self.cfg.push_assign(block,source_info,is_min,Rvalue::BinaryOp(BinOp::Eq,Box::new((lhs.to_copy(),min))),);let is_neg_1=Operand::Move(is_neg_1);let is_min=Operand::Move(is_min);",
    "self.cfg.push_assign(block,source_info,of,Rvalue::BinaryOp(BinOp::BitAnd,Box::new((is_neg_1,is_min))),);block=self.assert(block,Operand::Move(of),false,overflow_err,span);}Rvalue::BinaryOp(op,Box::new((lhs,rhs)))}",
    "_=>Rvalue::BinaryOp(op,Box::new((lhs,rhs))),};block.and(rvalue)"
  ],`let source_info = self.source_info(span);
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
return BlockAnd.and(block, rvalue);`);
}
