import type {Integer} from "./host-arithmetic";
import {black_box} from "./std-checked";
import type {Word} from "./host-words";

export type f32=number;
export type f64=number;
const max=2**128-2**104;
export const f32=Object.freeze({
  NAN:NaN,INFINITY:Infinity,NEG_INFINITY:-Infinity,MAX:max,MIN:-max,
});
export const f64=Object.freeze({
  NAN:NaN,INFINITY:Infinity,NEG_INFINITY:-Infinity,MAX:Number.MAX_VALUE,MIN:-Number.MAX_VALUE,
});

// Rust truncates towards zero, saturates infinities and overflows,
// and maps NaN to zero. Compare in bigint space so 64- and 128-bit
// bounds never cross a lossy Number conversion.
export function floatCast(value:number,to:Word){
  if(Number.isNaN(value))return 0n;
  if(value===Infinity)return to.MAX;
  if(value===-Infinity)return to.MIN;
  const n=BigInt(Math.trunc(value));
  return n>to.MAX?to.MAX:n<to.MIN?to.MIN:n;
}

export type Expr=()=>bigint;
// Only a literal or a primitive float constant can be captured here.
// The Rust macro may use an expression repeatedly, so each read re-runs
// both the intrinsic on the actual float and the conversion.
class FloatExpr {
  constructor(private readonly value:number){}
  as(to:Word):Expr {return ()=>floatCast(black_box(this.value),to);}
}
export function box(x:number){return new FloatExpr(x);}

// Use the binary32 representation at every arithmetic boundary. Comparison
// macros that operate on the encoding distinguish signed zero from +0.
export function round(n:f32){return Math.fround(n);}
export function exp(n:f32){return Math.fround(Math.exp(Math.fround(n)));}
export function abs(n:f32){return Math.abs(Math.fround(n));}
export function is_nan(n:f32){return Number.isNaN(n);}
export function to_bits(n:f32){
  const data=new DataView(new ArrayBuffer(4));
  data.setFloat32(0,n);
  return data.getUint32(0);
}
export const consts={E:Math.fround(Math.E),PI:Math.fround(Math.PI)};
export const intrinsics={
  fabs:abs,
  saturating_add(x:Integer,y:bigint){return x.saturating_add(y);},
  saturating_sub(x:Integer,y:bigint){return x.saturating_sub(y);},
};
