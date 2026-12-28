// The native operators are exact on BigInt. Narrow only at Rust operation
// boundaries. Division truncates towards zero; MIN / -1 is the only
// nonzero divisor case where a signed quotient can exceed its range.
import type {Word} from "./host-words";
export type IntResult=bigint|null|readonly [bigint,boolean];

export function narrow(type:Word,value:bigint){
  return type.signed?BigInt.asIntN(type.BITS,value):BigInt.asUintN(type.BITS,value);
}
export function assert_int_eq(type:Word,value:IntResult,expected:IntResult){
  if(!Bun.deepEquals(value,expected))throw Error("assertion failed: integer results differ");
  if(value!==null)type.check(typeof value==="bigint"?value:value[0]);
}
export class Integer{
  constructor(readonly type:Word,readonly n:bigint){type.check(n);}
  default(){return new Integer(this.type,0n);}
  private operand(other:Integer){
    if(this.type!==other.type)throw TypeError("integer types differ");
    return other.n;
  }
  eq(other:Integer){return this.n===this.operand(other);}
  lt(other:Integer){return this.n<this.operand(other);}
  gt(other:Integer){return this.n>this.operand(other);}
  ge(other:Integer){return this.n>=this.operand(other);}
  le(other:Integer){return this.n<=this.operand(other);}
  min(other:Integer){return this.le(other)?this:other;}
  max(other:Integer){return this.gt(other)?this:other;}
  add(other:Integer){return new Integer(this.type,this.n+this.operand(other));}
  sub(other:Integer){return new Integer(this.type,this.n-this.operand(other));}
  private checked(n:bigint){return n<this.type.MIN||n>this.type.MAX?null:n;}
  private saturating(n:bigint){return n<this.type.MIN?this.type.MIN:n>this.type.MAX?this.type.MAX:n;}
  private overflowing(n:bigint):[bigint,boolean]{
    const wrapped=narrow(this.type,n);
    return [wrapped,wrapped!==n];
  }
  private shifts(n:bigint){
    if(n<0n||n>0xffff_ffffn)throw RangeError("shift outside u32");
    return BigInt(this.type.BITS);
  }
  checked_shl(n:bigint){return n>=this.shifts(n)?null:narrow(this.type,this.n<<n);}
  checked_shr(n:bigint){return n>=this.shifts(n)?null:this.n>>n;}
  wrapping_shl(n:bigint){return narrow(this.type,this.n<<(n%this.shifts(n)));}
  wrapping_shr(n:bigint){return this.n>>(n%this.shifts(n));}
  checked_add(n:bigint){return this.checked(this.n+n);}
  checked_sub(n:bigint){return this.checked(this.n-n);}
  checked_mul(n:bigint){return this.checked(this.n*n);}
  checked_div(n:bigint){return n===0n?null:this.checked(this.n/n);}
  wrapping_add(n:bigint){return narrow(this.type,this.n+n);}
  wrapping_sub(n:bigint){return narrow(this.type,this.n-n);}
  wrapping_mul(n:bigint){return narrow(this.type,this.n*n);}
  wrapping_div(n:bigint){return narrow(this.type,this.n/n);}
  saturating_add(n:bigint){if(typeof n!=="bigint")throw TypeError("integer required");return this.saturating(this.n+n);}
  saturating_sub(n:bigint){if(typeof n!=="bigint")throw TypeError("integer required");return this.saturating(this.n-n);}
  saturating_mul(n:bigint){return this.saturating(this.n*n);}
  saturating_div(n:bigint){return this.saturating(this.n/n);}
  overflowing_add(n:bigint){return this.overflowing(this.n+n);}
  overflowing_sub(n:bigint){return this.overflowing(this.n-n);}
  overflowing_mul(n:bigint){return this.overflowing(this.n*n);}
  overflowing_div(n:bigint){return this.overflowing(this.n/n);}
}
export function shift(type:Word,amount:bigint){
  if(amount<0n||amount>=BigInt(type.BITS))throw RangeError("shift out of range");
  return amount;
}
