import {implMethods} from "./fragment";
import {macroUses} from "./mbe-fragment";
import {methods,select,projection,upstream,writeFragments} from "./projection";

export async function constOperatorFragment(input?:string){
  const file="rustc_const_eval/src/interpret/operator",t=await upstream(file,input);
  const source=macroUses(t,["Float","mir","InterpResult","span_bug","TyAndLayout","ScalarInt","ImmTy","InterpCx"]);
  source.push(select(t,"impl<'tcx, M: Machine<'tcx>> InterpCx<'tcx, M> {").join(" "));
  const out=['import { Float, BinOp, UnOp, InterpResult, TyAndLayout, ScalarInt, ImmTy, is_overflowing, i128, u128, bool, match, Base, assert_eq, assert, span_bug } from "../../../../src/const-scalar";',"","const { Eq, Ne, Lt, Le, Gt, Ge, BitAnd, BitOr, BitXor, Shl, Shr, Add, Sub, Mul, AddWithOverflow, SubWithOverflow, MulWithOverflow, Div, Rem } = BinOp;","","export class InterpCx extends Base {"];
  const method=methods(implMethods(t,"InterpCx","binary_int_op"),source,out);
  const cmp=[["Eq","=="],["Ne","!="],["Lt","<"],["Le","<="],["Gt",">"],["Ge",">="]];
  const bits=[["BitAnd","&"],["BitOr","|"],["BitXor","^"]];
  const float=[["Add","+"],["Sub","-"],["Mul","*"],["Div","/"],["Rem","%"]];
  const cmpArms=cmp.map(([name,op])=>name+"=>ImmTy::from_bool(l"+op+"r,*self.tcx),");
  const cmpTS=cmp.map(([name,op])=>"    case "+name+": return ImmTy.from_bool(l "+op+" r, self.tcx);").join("\n");
  method("binary_bool_op","(bin_op: BinOp, l: bool, r: bool): ImmTy",[
    "let res=match bin_op{",...[...cmp,...bits].map(([name,op])=>name+"=>l"+op+"r,"), '_=>span_bug!(self.cur_span(),"Invalid operation on bool: {:?}",bin_op),};ImmTy::from_bool(res,*self.tcx)'],`
let res = match(bin_op, [
${[...cmp,...bits].map(([name,op])=>{
  const cast=op.startsWith("<") || op.startsWith(">")?"+":"";
  const ts=op==="&"?"&&":op==="|"?"||":op==="^"?"!==":op;
  return "    "+name+", "+cast+"l "+ts+" "+cast+"r,";
}).join("\n")}
], null);
if (res === null) return span_bug(self.cur_span(), "Invalid operation on bool: {:?}", bin_op);
return ImmTy.from_bool(res, self.tcx);`);
  method("binary_float_op","<F extends Float>(bin_op: BinOp, layout: TyAndLayout, l: F, r: F): ImmTy",[
    "let adjust_nan=|f:F|->F{self.adjust_nan(f,&[l,r])};match bin_op{",...cmpArms,...float.map(([name,op])=>name+"=>ImmTy::from_scalar(adjust_nan((l"+op+"r).value).into(),layout),"),
    '_=>span_bug!(self.cur_span(),"invalid float op: `{:?}`",bin_op),}'],`
let adjust_nan = (f: Float) => self.tcx.adjust_nan(f, [l, r]);
switch (bin_op) {
${cmpTS}
${float.map(([name,op])=>"    case "+name+": return ImmTy.from_scalar(adjust_nan(l "+op+" r), layout);").join("\n")}
    default: return span_bug(self.cur_span(), "invalid float op: \`{:?}\`", bin_op);
}`);
  method("binary_int_op","(bin_op: BinOp, left: ImmTy, right: ImmTy): InterpResult<ImmTy>",[
    "let l=left.to_scalar_int()?;let r=right.to_scalar_int()?;let l_signed=||l.to_int(left.layout.size);let l_unsigned=||l.to_uint(left.layout.size);let r_signed=||r.to_int(right.layout.size);let r_unsigned=||r.to_uint(right.layout.size);",
    "let with_overflow=bin_op.is_overflowing();if matches!(bin_op,Shl","|Shr","){let l_bits=left.layout.size.bits();",
    "let (shift_amount,overflow)=if right.layout.backend_repr.signedness().is_signed(){let shift_amount=r_signed();let rem=shift_amount.rem_euclid(l_bits.into());(u128::try_from(rem).unwrap(),rem!=shift_amount)}else{let shift_amount=r_unsigned();let rem=shift_amount.rem_euclid(l_bits.into());(rem,rem!=shift_amount)};",
    "let result=if left.layout.backend_repr.signedness().is_signed(){let l=l_signed();let result=match bin_op{Shl","=>l.checked_shl(shift_amount).unwrap(),Shr","=>l.checked_shr(shift_amount).unwrap(),","};ScalarInt::truncate_from_int(result,left.layout.size).0}else{let l=l_unsigned();let result=match bin_op{Shl","=>l.checked_shl(shift_amount).unwrap(),Shr","=>l.checked_shr(shift_amount).unwrap(),","};ScalarInt::truncate_from_uint(result,left.layout.size).0};",
    "return interp_ok(ImmTy::from_scalar_int(result,left.layout));}",
     'if left.layout.ty!=right.layout.ty{span_bug!(self.cur_span(),"invalid asymmetric binary op {bin_op:?}: {l:?} ({l_ty}), {r:?} ({r_ty})",l_ty=left.layout.ty,r_ty=right.layout.ty,)}' ,
    "let size=left.layout.size;if left.layout.backend_repr.signedness().is_signed(){",
    "let op:Option<fn(&i128,&i128)->bool> =match bin_op{Lt=>Some(i128::lt),Le=>Some(i128::le),Gt=>Some(i128::gt),Ge=>Some(i128::ge),_=>None,};if let Some(op)=op{return interp_ok(ImmTy::from_bool(op(&l_signed(),&r_signed()),*self.tcx));}",
    "let op:Option<fn(i128,i128)->(i128,bool)> =match bin_op{Div if r.is_null()=>throw_ub!(DivisionByZero),Rem if r.is_null()=>throw_ub!(RemainderByZero),Div=>Some(i128::overflowing_div),Rem=>Some(i128::overflowing_rem),Add","|AddWithOverflow=>Some(i128::overflowing_add),Sub","|SubWithOverflow=>Some(i128::overflowing_sub),Mul","|MulWithOverflow=>Some(i128::overflowing_mul),_=>None,};if let Some(op)=op{let l=l_signed();let r=r_signed();",
    "if matches!(bin_op,Rem|Div){if l==size.signed_int_min()&&r==-1{","}}",
    "let(result,oflo)=op(l,r);let(result,lossy)=ScalarInt::truncate_from_int(result,left.layout.size);let overflow=oflo||lossy;",
    "let res=ImmTy::from_scalar_int(result,left.layout);return interp_ok(if with_overflow{let overflow=ImmTy::from_bool(overflow,*self.tcx);ImmTy::from_pair(res,overflow,self)}else{res});}}",
    "let l=l_unsigned();let r=r_unsigned();","interp_ok(match bin_op{",...cmpArms,
    "BitOr=>ImmTy::from_uint(l|r,left.layout),BitAnd=>ImmTy::from_uint(l&r,left.layout),BitXor=>ImmTy::from_uint(l^r,left.layout),_=>{",
    "let op:fn(u128,u128)->(u128,bool)=match bin_op{Add","|AddWithOverflow=>u128::overflowing_add,Sub","|SubWithOverflow=>u128::overflowing_sub,Mul","|MulWithOverflow=>u128::overflowing_mul,Div if r==0=>throw_ub!(DivisionByZero),Rem if r==0=>throw_ub!(RemainderByZero),Div=>u128::overflowing_div,Rem=>u128::overflowing_rem,",
    '_=>span_bug!(self.cur_span(),"invalid binary op {:?}: {:?}, {:?} (both {})",bin_op,left,right,right.layout.ty,),',
    "};let(result,oflo)=op(l,r);let(result,lossy)=ScalarInt::truncate_from_uint(result,left.layout.size);let overflow=oflo||lossy;",
    "let res=ImmTy::from_scalar_int(result,left.layout);if with_overflow{let overflow=ImmTy::from_bool(overflow,*self.tcx);ImmTy::from_pair(res,overflow,self)}else{res}}})"],`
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
if (left.layout.ty !== right.layout.ty) {
    return span_bug(
        self.cur_span(),
        "invalid asymmetric binary op {bin_op:?}: {l:?} ({l_ty}), {r:?} ({r_ty})",
        bin_op, l, left.layout.ty, r, right.layout.ty,
    );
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
${cmp.map(([name,op])=>"        case "+name+": return ImmTy.from_bool(l "+op+" r, self.tcx);").join("\n")}
        case BitOr: return ImmTy.from_uint(l | r, left.layout);
        case BitAnd: return ImmTy.from_uint(l & r, left.layout);
        case BitXor: return ImmTy.from_uint(l ^ r, left.layout);
    }
    let op = match(bin_op, [
        [Add, AddWithOverflow], u128.overflowing_add,
        [Sub, SubWithOverflow], u128.overflowing_sub,
        [Mul, MulWithOverflow], u128.overflowing_mul,
        Div, u128.overflowing_div, Rem, u128.overflowing_rem,
    ], null);
    if (!op) return span_bug(
        self.cur_span(),
        "invalid binary op {:?}: {:?}, {:?} (both {})",
        bin_op, left, right, right.layout.ty,
    );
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
}`);
  method("binary_op","(bin_op: BinOp, left: ImmTy, right: ImmTy): InterpResult<ImmTy>",[
    "match left.layout.ty.kind(){","ty::Bool=>{assert_eq!(left.layout.ty,right.layout.ty);","let left=left.to_scalar();let right=right.to_scalar();interp_ok(self.binary_bool_op(bin_op,left.to_bool()?,right.to_bool()?))}",
    "ty::Float(fty)=>{assert_eq!(left.layout.ty,right.layout.ty);","let layout=left.layout;let left=left.to_scalar();let right=right.to_scalar();interp_ok(match fty{",
    "FloatTy::F32=>{self.binary_float_op(bin_op,layout,left.to_f32()?,right.to_f32()?)}FloatTy::F64=>{self.binary_float_op(bin_op,layout,left.to_f64()?,right.to_f64()?)}",
    "})}_ if left.layout.ty.is_integral()=>{",'assert!(right.layout.ty.is_integral(),"Unexpected types for BinOp: {} {:?} {}",left.layout.ty,bin_op,right.layout.ty);',"self.binary_int_op(bin_op,left,right)}",'_=>span_bug!(self.cur_span(),"Invalid MIR: bad LHS type for binop: {}",left.layout.ty),}'],`
switch (left.layout.ty.tag) {
    case "Bool": {
        assert_eq(left.layout.ty, right.layout.ty);
        let left_scalar = left.to_scalar();
        let right_scalar = right.to_scalar();
        return self.binary_bool_op(bin_op, left_scalar.to_bool(), right_scalar.to_bool());
    }
    case "Float": {
        assert_eq(left.layout.ty, right.layout.ty);
        let layout = left.layout;
        let left_scalar = left.to_scalar();
        let right_scalar = right.to_scalar();
        switch (layout.size.bits()) {
            case 32: return self.binary_float_op(bin_op, layout, left_scalar.to_f32(), right_scalar.to_f32());
            case 64: return self.binary_float_op(bin_op, layout, left_scalar.to_f64(), right_scalar.to_f64());
        }
        return null;
    }
    default: if (left.layout.ty.integer()) {
        assert(
            right.layout.ty.integer(), "Unexpected types for BinOp: {} {:?} {}",
            left.layout.ty, bin_op, right.layout.ty,
        );
        return self.binary_int_op(bin_op, left, right);
    }
}
return span_bug(self.cur_span(), "Invalid MIR: bad LHS type for binop: {}", left.layout.ty);`);
  method("unary_op","(un_op: UnOp, val: ImmTy): ImmTy",[
    "let layout=val.layout;","match layout.ty.kind(){ty::Bool=>{let val=val.to_scalar();let val=val.to_bool()?;let res=match un_op{Not=>!val,",'_=>span_bug!(self.cur_span(),"Invalid bool op {:?}",un_op),',"};interp_ok(ImmTy::from_bool(res,*self.tcx))}",
    "ty::Float(fty)=>{let val=val.to_scalar();",'if un_op!=Neg{span_bug!(self.cur_span(),"Invalid float op {:?}",un_op);}',"let res=match fty{","FloatTy::F32=>Scalar::from_f32(-val.to_f32()?),FloatTy::F64=>Scalar::from_f64(-val.to_f64()?),","};interp_ok(ImmTy::from_scalar(res,layout))}",
    "ty::Int(..)=>{let val=val.to_scalar().to_int(layout.size)?;let res=match un_op{Not=>!val,Neg=>val.wrapping_neg(),",'_=>span_bug!(self.cur_span(),"Invalid integer op {:?}",un_op),',"};let res=ScalarInt::truncate_from_int(res,layout.size).0;interp_ok(ImmTy::from_scalar(res.into(),layout))}",
    "ty::Uint(..)=>{let val=val.to_scalar().to_uint(layout.size)?;let res=match un_op{Not=>!val,",'_=>span_bug!(self.cur_span(),"Invalid unsigned integer op {:?}",un_op),',"};let res=ScalarInt::truncate_from_uint(res,layout.size).0;interp_ok(ImmTy::from_scalar(res.into(),layout))}","}"],`
let layout = val.layout;
switch (layout.ty.tag) {
    case "Bool": {
        let value = val.to_scalar().to_bool();
        if (un_op !== UnOp.Not) return span_bug(self.cur_span(), "Invalid bool op {:?}", un_op);
        let res = !value;
        return ImmTy.from_bool(res, self.tcx);
    }
    case "Float": {
        let value = val.to_scalar();
        if (un_op !== UnOp.Neg) return span_bug(self.cur_span(), "Invalid float op {:?}", un_op);
        let res = layout.size.bits() === 32 ? -value.to_f32() : -value.to_f64();
        return ImmTy.from_scalar(res, layout);
    }
    case "Int": {
        let value = val.to_scalar().to_int(layout.size);
        if (un_op !== UnOp.Not && un_op !== UnOp.Neg) return span_bug(self.cur_span(), "Invalid integer op {:?}", un_op);
        let res = un_op === UnOp.Not ? ~value : i128.wrapping_neg(value);
        res = ScalarInt.truncate_from_int(res, layout.size)[0];
        return ImmTy.from_scalar_int(res, layout);
    }
    case "Uint": {
        let value = val.to_scalar().to_uint(layout.size);
        if (un_op !== UnOp.Not) return span_bug(self.cur_span(), "Invalid unsigned integer op {:?}", un_op);
        let res = ~value;
        res = ScalarInt.truncate_from_uint(res, layout.size)[0];
        return ImmTy.from_scalar_int(res, layout);
    }
    default: throw TypeError();
}`);
  source.push("}");
  out.push("}");
  return projection(file,source,out);
}
if(import.meta.main)await writeFragments([await constOperatorFragment()]);
