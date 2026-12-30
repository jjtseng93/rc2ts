// A macro can accept u8 and u128 in calls to the same function. Keep its
// operands exact in one bigint domain and its *storage* at the Rust width.
import {Ordering,sharedAtomicBuffer} from "./atomics";
export {black_box,assert_eq} from "./std-checked";

import type {Result} from "./compat";

// TryFromIntError carries the overflow direction. The source is a Rust
// integer, so the text parsing and NonZero-only variants cannot occur.
export class TryFromIntError {
  constructor(private readonly reason:"NegOverflow"|"PosOverflow"){}
  kind(){return this.reason;}
  toString(){
    return this.reason==="NegOverflow"?"number too small to fit in target type":"number too large to fit in target type";
  }
}
export class Word {
  readonly MAX:bigint;
  readonly MIN:bigint;
  constructor(readonly BITS:number,readonly signed:boolean) {
    const top=1n<<BigInt(BITS-Number(signed));
    this.MAX=top-1n;
    this.MIN=signed?-top:0n;
  }
  try_from(x:bigint):Result<bigint,TryFromIntError>{
    if(typeof x!=="bigint")throw TypeError("integer required");
    if(x<this.MIN)return {ok:false,error:new TryFromIntError("NegOverflow")};
    if(x>this.MAX)return {ok:false,error:new TryFromIntError("PosOverflow")};
    return {ok:true,value:x};
  }
  cast(x:bigint){return this.signed?BigInt.asIntN(this.BITS,x):BigInt.asUintN(this.BITS,x);}
  wrapping_add(x:bigint,y:bigint){return this.cast(x+y);}
  wrapping_mul(x:bigint,y:bigint){return this.cast(x*y);}
  shl(x:bigint,n:bigint){
    if(n<0n||n>=BigInt(this.BITS))throw RangeError("attempt to shift left with overflow");
    return this.cast(x<<n);
  }
  shr(x:bigint,n:bigint){
    if(n<0n||n>=BigInt(this.BITS))throw RangeError("attempt to shift right with overflow");
    return this.check(x)>>n;
  }
  wrapping_shl(x:bigint,n:bigint){return this.cast(x<<(n&BigInt(this.BITS-1)));}
  to_le_bytes(value:bigint){
    let n=this.check(value);
    const bytes:number[]=[];
    for(let i=0;i<this.BITS;i+=8){bytes.push(Number(n&255n));n>>=8n;}
    return bytes;
  }
  from_le_bytes(bytes:import("./host-byte-ptr").Bytes){
    if(bytes.end-bytes.start!==this.BITS/8)throw RangeError("wrong byte length");
    let x=0n;
    for(let i=bytes.end;i>bytes.start;)x=x<<8n|BigInt(bytes.data[--i]);
    return this.cast(x);
  }
  check(x:bigint):bigint {
    if(typeof x!=="bigint"||x<this.MIN||x>this.MAX)throw RangeError("integer out of range");
    return x;
  }
}
export type u8=bigint;
export type u16=bigint;
export type u32=bigint;
export type u64=bigint;
export type u128=bigint;
export type i8=bigint;
export type i16=bigint;
export type i32=bigint;
export type i64=bigint;
export type i128=bigint;
export type usize=bigint;
export type isize=bigint;
export const u8=new Word(8,false),u16=new Word(16,false),u32=new Word(32,false);
export const i8=new Word(8,true),i16=new Word(16,true),i32=new Word(32,true);
export const u64=new Word(64,false),u128=new Word(128,false),usize=u64;
export const i64=new Word(64,true),i128=new Word(128,true),isize=i64;

// Only integer-origin addresses enter this view. There is no conversion
// from a JS object to an address, and no memory access through the value.
declare const $address:unique symbol;
export type $const<T>=bigint&{readonly [$address]:T};

// NonZero<T> has T's bit representation. The only operation supported here
// is reinterpreting those bits as the very same integer type.
export const NonZero={
  new(value:bigint,bits:number){
    if(typeof value!=="bigint"||value<0n||value>=(1n<<BigInt(bits)))throw RangeError("invalid unsigned value");
    return value===0n?null:value;
  }
};
export function transmute<A extends bigint,B extends bigint=bigint>(value:A,dest:Word):B {
  return (dest.signed?BigInt.asIntN(dest.BITS,value):BigInt.asUintN(dest.BITS,value)) as B;
}

export const SeqCst=Ordering.SeqCst;
export class Atomic {
  constructor(readonly kind:Word){}
  new(value:bigint){return new Cell(this.kind,this.kind.check(value));}
}
export const AtomicI8=new Atomic(i8),AtomicI16=new Atomic(i16),AtomicI32=new Atomic(i32);
export const AtomicU8=new Atomic(u8),AtomicU16=new Atomic(u16),AtomicU32=new Atomic(u32);
export const AtomicI64=new Atomic(i64),AtomicU64=new Atomic(u64);
export const AtomicIsize=AtomicI64,AtomicUsize=AtomicU64;
function cells(kind:Word){
  const shared=sharedAtomicBuffer(kind.BITS/8);
  switch(kind.BITS){
    case 8:return kind.signed?new Int8Array(shared):new Uint8Array(shared);
    case 16:return kind.signed?new Int16Array(shared):new Uint16Array(shared);
    case 32:return kind.signed?new Int32Array(shared):new Uint32Array(shared);
    case 64:return kind.signed?new BigInt64Array(shared):new BigUint64Array(shared);
    default:throw RangeError("unsupported atomic width");
  }
}
class Cell {
  readonly #cell:ReturnType<typeof cells>;
  constructor(private readonly kind:Word,value:bigint){
    const cell=this.#cell=cells(kind);
    if(cell instanceof BigInt64Array||cell instanceof BigUint64Array)Atomics.store(cell,0,value);
    else Atomics.store(cell,0,Number(value));
  }
  load(_order:typeof SeqCst){
    const cell=this.#cell;
    if(cell instanceof BigInt64Array||cell instanceof BigUint64Array)return Atomics.load(cell,0);
    return BigInt(Atomics.load(cell,0));
  }
  private extremum(value:bigint,maximum:boolean){
    const cell=this.#cell;
    this.kind.check(value);
    // Keep comparison and exchange in the backing array's exact native
    // domain. Even when old wins, fetch_min/max still performs a write.
    if(cell instanceof BigInt64Array||cell instanceof BigUint64Array){
      let old=Atomics.load(cell,0);
      for(;;){
        const next=(maximum?old<value:old>value)?value:old;
        // Keep the native result typed as bigint when Bun sees both
        // number and bigint Atomics overloads in the same function.
        const observed=BigInt(Atomics.compareExchange(cell,0,old,next));
        if(observed===old)return old;
        old=observed;
      }
    }
    const input=Number(value);
    let old=Atomics.load(cell,0);
    for(;;){
      const next=(maximum?old<input:old>input)?input:old;
      const observed=Atomics.compareExchange(cell,0,old,next);
      if(observed===old)return BigInt(old);
      old=observed;
    }
  }
  fetch_max(value:bigint,_order:typeof SeqCst){return this.extremum(value,true);}
  fetch_min(value:bigint,_order:typeof SeqCst){return this.extremum(value,false);}
}
