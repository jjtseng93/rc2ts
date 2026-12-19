import {methods as implMethods} from "./codegen-fragment";
import {macroUses} from "./mbe-fragment";
import {upstream,select,methods,projection,writeFragments} from "./projection";

export async function rvalueFragment(input?:string){
  const file="rustc_codegen_ssa/src/mir/rvalue";
  const t=await upstream(file,input),source=macroUses(t,["Signedness","mir","Ty","FunctionCx","OperandRef","OperandRefBuilder","OperandValue","PlaceRef","base"]);
  source.push(select(t,"impl<'a,'tcx,Bx: BuilderMethods<'a,'tcx>> FunctionCx<'a,'tcx,Bx>{").join(" "));
  const out=[
    'import { abi, Signedness, mir, Ty, Base, OperandRef, OperandRefBuilder, OperandValue, PlaceRef, base, Bx, SBuilder, OverflowOp, overflowing_to_wrapping } from "../../../../src/codegen";',
    "", "export class FunctionCx<tcx> extends Base<tcx> {"
  ];
  const method=methods(implMethods(t,"FunctionCx","codegen_scalar_binop"),source,out);
  method("codegen_rvalue","(bx: Bx, dest: PlaceRef, rvalue: mir.Rvalue<tcx>)",[
    "match *rvalue { mir::Rvalue::Use(ref operand,with_retag)=>{",
    "let cg_operand=self.codegen_operand(bx,operand);",
    "cg_operand.store_with_annotation_and_flags(bx,dest,flags); }",
    "_=>{let temp=self.codegen_rvalue_operand(bx,rvalue);temp.store_with_annotation(bx,dest);} }"
  ],`rvalue = mir.check(rvalue);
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
}`);
  method("cast_immediate","(bx: Bx, imm: Bx.Value, from_scalar: abi.Scalar, from_backend_ty: Bx.Type, to_scalar: abi.Scalar, to_backend_ty: Bx.Type): Bx.Value",[
    "imm=match(from_scalar.primitive(),to_scalar.primitive()){(Int(_,signedness),Int(..))=>bx.intcast(imm,to_backend_ty,signedness),","};Some(imm)"
  ],`if (imm.ty !== from_backend_ty) throw TypeError();
if (from_scalar.primitive().integer() && to_scalar.primitive().integer()) {
    let signedness = from_scalar.signedness();
    imm = bx.intcast(imm, to_backend_ty, signedness);
    return imm;
}
throw SyntaxError();`,false);
  method("codegen_rvalue_operand","(bx: Bx, rvalue: mir.Rvalue<tcx>): OperandRef",[
    "match *rvalue { mir::Rvalue::Cast(ref kind,ref source,mir_cast_ty)=>{let operand=self.codegen_operand(bx,source);",
    "let cast=bx.cx().layout_of(self.monomorphize(mir_cast_ty));",
    "mir::CastKind::IntToInt","let imm=operand.immediate();",
    "let abi::BackendRepr::Scalar(from_scalar)=operand.layout.backend_repr",
    "let from_backend_ty=bx.cx().immediate_backend_type(operand.layout);",
    "let to_backend_ty=bx.cx().immediate_backend_type(cast);",
    "let abi::BackendRepr::Scalar(to_scalar)=cast.layout.backend_repr",
    "self.cast_immediate(bx,imm,from_scalar,from_backend_ty,to_scalar,to_backend_ty,).map(OperandValue::Immediate)",
    "OperandRef {val,layout:cast,move_annotation:None} }",
    `mir::Rvalue::BinaryOp(op_with_overflow,(ref lhs,ref rhs)) if let Some(op)=op_with_overflow.overflowing_to_wrapping()=>{
       let lhs=self.codegen_operand(bx,lhs);let rhs=self.codegen_operand(bx,rhs);
       let result=self.codegen_scalar_checked_binop(bx,op,lhs.immediate(),rhs.immediate(),lhs.layout.ty,);`,
    "let val_ty=op.ty(bx.tcx(),lhs.layout.ty,rhs.layout.ty);let operand_ty=Ty::new_tup(bx.tcx(),&[val_ty,bx.tcx().types.bool]);OperandRef{val:result,layout:bx.cx().layout_of(operand_ty),move_annotation:None,} }",
    "mir::Rvalue::BinaryOp(op,(ref lhs,ref rhs))=>{let lhs=self.codegen_operand(bx,lhs);let rhs=self.codegen_operand(bx,rhs);let llresult=",
    "self.codegen_scalar_binop(bx,op,lhs_val,rhs_val,lhs.layout.ty,rhs.layout.ty,),",
    "OperandRef {val:OperandValue::Immediate(llresult),layout:bx.cx().layout_of(op.ty(bx.tcx(),lhs.layout.ty,rhs.layout.ty)),move_annotation:None,} }",
    `mir::Rvalue::UnaryOp(op,ref operand)=>{let operand=self.codegen_operand(bx,operand);let is_float=operand.layout.ty.is_floating_point();
      let (val,layout)=match op {
      mir::UnOp::Not=>{let llval=bx.not(operand.immediate());(OperandValue::Immediate(llval),operand.layout)}
      mir::UnOp::Neg=>{let llval=if is_float{bx.fneg(operand.immediate())}else{bx.neg(operand.immediate())};(OperandValue::Immediate(llval),operand.layout)}`,
    "OperandRef {val,layout,move_annotation:None} }",
    "mir::Rvalue::Use(ref operand,_)=>self.codegen_operand(bx,operand),",
    "mir::Rvalue::Aggregate(ref kind,ref fields)=>{",
    "let layout=self.cx.layout_of(ty);let mut builder=OperandRefBuilder::new(layout);for (field_idx,field) in fields.iter_enumerated(){let op=self.codegen_operand(bx,field);",
    "builder.insert_field(bx,variant_index,fi,op);}","builder.build(bx.cx())","}","}"
  ],`rvalue = mir.check(rvalue);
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
}`);

  const ranges=["let is_float=lhs_ty.is_floating_point();let signedness=lhs_ty.signedness();match op {"];
  const body=["let is_float = lhs_ty.is_floating_point();","let signedness = lhs_ty.signedness();","switch (op) {"];
  for(const name of ["Add","Sub","Mul","Div","Rem"]){
    const fn=name.toLowerCase(),signed=name==="Div" || name==="Rem";
    ranges.push(`mir::BinOp::${name}=>{if is_float{bx.f${fn}(lhs,rhs)}else{`+
      (signed?`match signedness{Signedness::Signed=>bx.s${fn}(lhs,rhs),Signedness::Unsigned=>bx.u${fn}(lhs,rhs),}`:`bx.${fn}(lhs,rhs)`)+"}}");
    body.push(`    case mir.BinOp.${name}:
        if (is_float) { return bx.f${fn}(lhs, rhs); }`,signed?
      `        switch (signedness) {
            case Signedness.Signed: return bx.s${fn}(lhs, rhs);
            case Signedness.Unsigned: return bx.u${fn}(lhs, rhs);
        }`:
      `        return bx.${fn}(lhs, rhs);`);
  }
  for(const [op,fn] of [["BitOr","or"],["BitAnd","and"],["BitXor","xor"]]){
    ranges.push(`mir::BinOp::${op}=>bx.${fn}(lhs,rhs),`);
    body.push(`    case mir.BinOp.${op}: return bx.${fn}(lhs, rhs);`);
  }
  ranges.push(`mir::BinOp::Shl|mir::BinOp::ShlUnchecked=>{
      let rhs=base::build_shift_expr_rhs(bx,lhs,rhs,op==mir::BinOp::ShlUnchecked);bx.shl(lhs,rhs)
    }
    mir::BinOp::Shr|mir::BinOp::ShrUnchecked=>{
      let rhs=base::build_shift_expr_rhs(bx,lhs,rhs,op==mir::BinOp::ShrUnchecked);
      match signedness{Signedness::Signed=>bx.ashr(lhs,rhs),Signedness::Unsigned=>bx.lshr(lhs,rhs),}
    }
    mir::BinOp::Ne | mir::BinOp::Lt | mir::BinOp::Gt | mir::BinOp::Eq | mir::BinOp::Le | mir::BinOp::Ge=>{
      if is_float {bx.fcmp(base::bin_op_to_fcmp_predicate(op),lhs,rhs)}
      else {bx.icmp(base::bin_op_to_icmp_predicate(op,signedness),lhs,rhs)}
    }`,"}");
  body.push(`    case mir.BinOp.Shl: case mir.BinOp.ShlUnchecked:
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
}`);
  method("codegen_scalar_binop","(bx: SBuilder, op: mir.BinOp, lhs: Bx.Value, rhs: Bx.Value, lhs_ty: Ty<tcx>, rhs_ty: Ty<tcx>): Bx.Value",ranges,body.join("\n"),false);
  method("codegen_scalar_checked_binop","(bx: SBuilder, op: mir.BinOp, lhs: Bx.Value, rhs: Bx.Value, input_ty: Ty<tcx>): OperandValue",[
    `let (val,of)=match op {mir::BinOp::Add|mir::BinOp::Sub|mir::BinOp::Mul=>{
      let oop=match op {mir::BinOp::Add=>OverflowOp::Add,mir::BinOp::Sub=>OverflowOp::Sub,mir::BinOp::Mul=>OverflowOp::Mul,_=>unreachable!(),};
      bx.checked_binop(oop,input_ty,lhs,rhs)
    }`,"}; OperandValue::Pair(val,of)"
  ],`switch (op) {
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
}`,false);
  source.push("}");
  out.push("}");
  return projection(file,source,out);
}

if(import.meta.main)await writeFragments([await rvalueFragment()]);
