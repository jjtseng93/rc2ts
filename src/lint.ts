import type {Inference} from "./typeck";
import type {HirId} from "./hir";
import type {Span} from "./parse-compat";
import {scalarType,pointer_width,floatValue} from "./scalar";
export type {HirId,Span};
export * as ty from "../output/rustc_ast_ir/src/lib.partial";
export * as hir from "./typeck-ast";
export * as ast from "./typeck-ast";
export {Scalar} from "./ast";
export {type Option,type bool,type Symbol,Some,None,assert} from "./compat";
export {ScalarType as Ty} from "./scalar";


import * as abi from "./abi-integer";
import {IntegerImpl} from "../output/rustc_abi/src/lib.partial";
export {i128,u128,type str} from "./abi-integer";

// Values smaller than 128 bits can always be widened without losing bits.
class Bound {
  constructor(readonly value:bigint){}
  into(){return BigInt(this.value);}
}
class BoundPair { constructor(readonly MIN:Bound,readonly MAX:Bound){} }
function bounds(value:{MIN:bigint,MAX:bigint}){
  return new BoundPair(new Bound(value.MIN),new Bound(value.MAX));
}
export const i8=bounds(abi.i8),i16=bounds(abi.i16),i32=bounds(abi.i32),i64=bounds(abi.i64);
export const u8=bounds(abi.u8),u16=bounds(abi.u16),u32=bounds(abi.u32),u64=bounds(abi.u64);

export function map<T,U>(value:T|null,f:(value:T)=>U):U|null{return value===null?null:f(value);}
// Only materialize the suggestion wrapper for an out-of-range literal.
export class Integer {
  private constructor(private readonly value:abi.Integer){}
  static fit_signed(x:bigint){return new Integer(IntegerImpl.fit_signed(x));}
  static fit_unsigned(x:bigint){return new Integer(IntegerImpl.fit_unsigned(x));}
  static int_ty_str(self:Integer){return self.int_ty_str();}
  size(){return Number(IntegerImpl.size(this.value));}
  int_ty_str(){return IntegerImpl.int_ty_str(this.value);}
  uint_ty_str(){return IntegerImpl.uint_ty_str(this.value);}
}
export const SingleS=32,DoubleS=64;
export type Semantics=typeof SingleS|typeof DoubleS;
export class IeeeFloat<S extends Semantics>{
  private constructor(readonly value:number,readonly width:S){}
  static parse<S extends Semantics>(v:string,width:S){return new IeeeFloat(floatValue(v,width),width);}
  is_infinite(){return !Number.isFinite(this.value);}
}
export const OVERFLOWING_LITERALS="overflowing_literals";

export class LateContext<tcx=unknown> {
  private readonly session={target:{pointer_width}};
  constructor(readonly results:Inference){}
  sess(){return this.session;}
  typeck_results(){return this;}
  node_type(id:HirId){return scalarType(this.results.node_type(id));}
  warn_span_lint(lint:string,span:Span,diagnostic:string){
    this.results.warnings.push(lint+": "+diagnostic+" at byte "+span.lo);
  }
  emit_span_lint(lint:string,span:Span,diagnostic:{ty:string,lit:string,min?:bigint,max?:bigint,help?:string|null}){
    const {ty,lit,min,max}=diagnostic;
    let msg=lint+": literal out of range for `"+ty+"`, found "+lit;
    if(min!==undefined)msg+=" (expected "+String(min)+"..="+String(max)+")";
    if(diagnostic.help)msg+=", consider using "+String(diagnostic.help);
    throw SyntaxError(msg+" at byte "+span.lo);
  }
}
export type tcx=unknown;
export function match_range(key:number,entries:readonly (number|bigint)[]):bigint;
export function match_range(key:number,entries:readonly (number|readonly [bigint,bigint])[]):readonly [bigint,bigint];
export function match_range(key:number,entries:readonly (number|bigint|readonly [bigint,bigint])[]){
  for(let i=0;i<entries.length;i+=2)if(entries[i]===key)return entries[i+1];
  throw TypeError();
}
export type PartialOrd=bigint;
export {matches} from "./compat";
export const UNUSED_COMPARISONS="unused_comparisons";
export const UnusedComparisons="comparison is useless due to type limits";
export function match(key:number,entries:readonly (boolean|number)[]):boolean;
export function match(key:number,entries:readonly number[],fallback:number):number;
export function match(key:number,entries:readonly (boolean|number)[],fallback?:number){
  for(let i=0;i<entries.length;i+=2)if(entries[i]===key)return entries[i+1];
  if(fallback!==undefined)return fallback;
  throw RangeError("not a comparison");
}
