import {panic} from "./std-panic";

// Rust checks MIN / -1 and MIN % -1 even without overflow checks.
// JS can also produce negative zero for either number operation.
export function divInt(a:number,b:number,min?:number){
  if(b===0)panic("attempt to divide by zero");
  if(b===-1&&typeof min==="number"&&a===min)panic("attempt to divide with overflow");
  return Math.trunc(a/b)||0;
}
export function remInt(a:number,b:number,min?:number){
  if(b===0)panic("attempt to calculate the remainder with a divisor of zero");
  if(b===-1&&typeof min==="number"&&a===min)panic("attempt to calculate the remainder with overflow");
  return a%b||0;
}
export function divBig(a:bigint,b:bigint,min?:bigint){
  if(b===0n)panic("attempt to divide by zero");
  if(b===-1n&&typeof min==="bigint"&&a===min)panic("attempt to divide with overflow");
  return a/b;
}
export function remBig(a:bigint,b:bigint,min?:bigint){
  if(b===0n)panic("attempt to calculate the remainder with a divisor of zero");
  if(b===-1n&&typeof min==="bigint"&&a===min)panic("attempt to calculate the remainder with overflow");
  return a%b;
}

// Evaluate the argument once and read it through a native array slot.
// Return the original value so Bun AOT keeps each receiver's concrete
// type and identity. Like Rust's black_box this is best effort. No caller
// can rely on an optimizer barrier or on the slot being materialized.
export function black_box<T>(value:T):T {
  [value].at(0);
  return value;
}

// Keep u32 as a JS number and u64 as a bigint. Check the input before
// narrowing it to a machine word so wrapping cannot turn it into zero.
export class NonZero<T extends number|bigint=bigint> {
  // A private slot gives Bun a stable access even when the value came
  // through a heterogeneous tuple and an Option in the same loop.
  readonly #raw:T;
  private constructor(raw:T){ this.#raw=raw; }
  // Widen TS literal types at the Rust integer boundary. NonZero::new(3u8)
  // and NonZero::new(2u8) are values of the same Rust type.
  static new(value:number):Option<NonZero<number>>;
  static new(value:bigint):Option<NonZero<bigint>>;
  static new<T extends number|bigint>(value:T):Option<NonZero<T>>;
  static new<T extends number|bigint>(value:T):Option<NonZero<T>>{
    if(typeof value==="number"){
      if(!Number.isInteger(value)||value<0||value>0xffff_ffff)throw RangeError("invalid u32");
      return value===0?null:new NonZero(value);
    }
    if(typeof value!=="bigint"||value<0n||value>0xffff_ffff_ffff_ffffn)throw RangeError("invalid u64");
    return value===0n?null:new NonZero(value);
  }
  get():T { return this.#raw; }
  // Retain a definite scalar kind when a native entry uses both widths.
  get_u32(this:NonZero<number>){
    const raw=this.#raw;
    if(typeof raw!=="number")throw TypeError("expected NonZero<u32>");
    return raw;
  }
  get_u64(this:NonZero<bigint>){
    const raw=this.#raw;
    if(typeof raw!=="bigint")throw TypeError("expected NonZero<u64>");
    return raw;
  }
  div_ceil(rhs:NonZero<T>):NonZero<T>{
    const x:number|bigint=this.#raw,y:number|bigint=rhs.#raw;
    // Never add the divisor to the dividend at the source width.
    if(typeof x==="bigint"&&typeof y==="bigint")
      return new NonZero((1n+(x-1n)/y) as T);
    if(typeof x==="number"&&typeof y==="number")
      return new NonZero((1+Math.floor((x-1)/y)) as T);
    throw TypeError("incompatible NonZero widths");
  }
  trailing_zeros():number {
    const raw:number|bigint=this.#raw;
    if(typeof raw==="number")return 31-Math.clz32(raw & -raw);
    const lo=Number(raw&0xffff_ffffn);
    const word=lo||Number(raw>>32n);
    return (lo?31:63)-Math.clz32(word & -word);
  }
}

// This source also ships inside standalone TS. Keep its result shape local.
export type $Result<T,E> = { ok:true; value:T } | { ok:false; error:E };
export type Option<T> = T | null;
// Keep Option values nullable at module boundaries. The method view
// survives only for the duration of a chain, including the None case.
class OptionMethods<T> {
  is_some():boolean {return this.value!==null;}
  is_none():boolean {return this.value===null;}
  is_none_or(test:(value:T)=>boolean){return this.value===null||test(this.value);}
  is_some_and(fn:(value:T)=>boolean):boolean{return this.value!==null&&fn(this.value);}
  ok_or_else<E>(f:()=>E):$Result<T,E>{
    return this.value===null?{ok:false,error:f()}:{ok:true,value:this.value};
  }
  constructor(readonly value:Option<T>){}
  unwrap():T {return unwrapOption(this.value);}
  expect(message:string):T {if(this.value===null)panic(message);return this.value;}
  map_or<U>(other:U,fn:(value:T)=>U):U{return this.value===null?other:fn(this.value);}
  map<U extends {}>(fn:(value:T)=>U):OptionMethods<U> {
    return new OptionMethods(this.value===null?null:fn(this.value));
  }
  unwrap_or(other:T):T {return this.value===null?other:this.value;}
  unwrap_or_default(this:OptionMethods<string>):string {return this.value??"";}
}
export function Option<T>(value:Option<T>){return new OptionMethods(value);}
export const None = null;
export function unwrapOption<T>(value:Option<T>):T {
  if(value===null)panic("called Option::unwrap() on a None value");
  return value;
}
export function Some<T extends {}>(value:T): Option<T> { return value; }

// Only None, unit variants of the same enum and scalar values reach this assertion.
export function assert_eq(value: unknown, expected: null | number | bigint | string | boolean, message?: string): void {
  // Mixed tuples and linked target modules can merge types in native
  // AOT. Compare values only after resolving both primitive tags.
  switch(typeof expected){
    case "bigint": if(typeof value==="bigint"&&value===expected)return;break;
    case "number": if(typeof value==="number"&&value===expected)return;break;
    case "string": if(typeof value==="string"&&value===expected)return;break;
    case "boolean": if(typeof value==="boolean"&&value===expected)return;break;
    default: if(value===null&&expected===null)return;
  }
  panic(message??(expected===null?"assertion failed: expected None":"assertion failed: values differ"));
}
