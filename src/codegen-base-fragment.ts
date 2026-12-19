import {item,matchArms,parts} from "./fragment";
import {macroUses} from "./mbe-fragment";
import {functions,projection,select,upstream,writeFragments} from "./projection";

export async function codegenCommonFragment(input?:string){
  const file="rustc_codegen_ssa/src/common",t=await upstream(file,input);
  const source=[select(t,"use crate::traits::*;").join(" ")];
  const out=['import type { Bx, Value, bool } from "../../../src/codegen-base";',""];
  for(const name of ["IntPredicate","RealPredicate"]){
    const def=item(t,"enum",name),variants=parts(def.body);
    if(variants.some(v=>v.length!==1))throw SyntaxError(name);
    source.push(def.tokens.join(" "));
    out.push("export enum "+name+" {",...variants.map(v=>"    "+v[0]+","),"}","");
  }
  functions(t,source,out)("shift_mask_val","(bx: Bx, llty: string, mask_llty: string, invert: bool): Value",[
    "if let Some(val)=bx.int_width(llty){let val=val-1;if invert{bx.const_int(mask_llty,!val as i64)}else{bx.const_uint(mask_llty,val)}}"
  ],`let val = bx.int_width(llty) - 1;
if (invert) return bx.const_int(mask_llty, ~val);
return bx.const_uint(mask_llty, val);`,true);
  return projection(file,source,out);
}

export async function codegenBaseFragment(input?:string){
  const file="rustc_codegen_ssa/src/base",t=await upstream(file,input);
  const source=macroUses(t,["Signedness","BinOp","IntPredicate","RealPredicate"]);
  source.push(select(t,"use crate::traits::*;").join(" "));
  const out=['import { Signedness, BinOp, IntPredicate, RealPredicate, Bx, Value, match, arms, common, bool } from "../../../src/codegen-base";',""];
  for(const name of ["bin_op_to_icmp_predicate","bin_op_to_fcmp_predicate"]){
    const f=item(t,"fn",name),integer=name.includes("icmp");
    const header=select(f.body,integer?"match(op,signedness){":"match op{");
    source.push([...f.head,"{",...header].join(" "));
    out.push(integer?"export const "+name+" = match<IntPredicate>([":"export const "+name+" = arms<BinOp, RealPredicate>([");
    for(const arm of matchArms(f.body.slice(header.length,-1))){
      if(arm.value[0]==="bug")continue;
      const pattern=arm.pattern.join("").replaceAll("::","."),value=arm.value.join("").replaceAll("::",".");
      if(!/^(IntPredicate|RealPredicate)\.\w+$/.test(value))throw SyntaxError(name);
      source.push(arm.tokens.join(" "));
      if(integer){
        const m=/^\((BinOp\.\w+),(_|Signedness\.\w+)\)$/.exec(pattern);
        if(!m)throw SyntaxError(pattern);
        out.push("    ["+m[1]+", "+(m[2]==="_"?"null":m[2])+", "+value+"],");
      }else{
        if(!/^BinOp\.\w+$/.test(pattern))throw SyntaxError(pattern);
        out.push("    [["+pattern+"], "+value+"],");
      }
    }
    source.push("} }");
    out.push("]);","");
  }
  functions(t,source,out)("build_shift_expr_rhs","(bx: Bx, lhs: Value, rhs: Value, is_unchecked: bool): Value",[
    "let mut rhs_llty=bx.cx().val_ty(rhs);let mut lhs_llty=bx.cx().val_ty(lhs);let mask=common::shift_mask_val(bx,lhs_llty,rhs_llty,false);if !is_unchecked{rhs=bx.and(rhs,mask);}",
    'let rhs_sz=bx.cx().int_width(rhs_llty).expect("rhs is not an integer");let lhs_sz=bx.cx().int_width(lhs_llty).expect("lhs is not an integer");',
    "if lhs_sz<rhs_sz{if is_unchecked{bx.unchecked_utrunc(rhs,lhs_llty)}else{bx.trunc(rhs,lhs_llty)}}else if lhs_sz>rhs_sz{assert!(lhs_sz<=256);bx.zext(rhs,lhs_llty)}else{rhs}"
  ],`let rhs_llty = bx.val_ty(rhs);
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
}`,true);
  return projection(file,source,out);
}

if(import.meta.main)await writeFragments([await codegenCommonFragment(),await codegenBaseFragment()]);
