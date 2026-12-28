import {usize} from "./collection-map";

// A numeric argument is bounded by a checked u32 index plus one.
// Math.clz32 computes this exactly at adjacent powers of two.
export function next_power_of_two(n:number){
  if(usize(n)>0x1_0000_0000)throw RangeError("expected u32 length");
  return n===0?1:2**(32-Math.clz32(n-1));
}
export function repeat<T extends number>(value:T,n:number):T[]{
  return new Array<T>(usize(n)).fill(value);
}

class ByteSlot<T extends number>{
  constructor(private bytes:Uint8Array,private i:number){}
  get value(){return this.bytes[this.i] as T;}
  set value(v:T){this.bytes[this.i]=v;}
}
class ByteRows<I extends number,T extends number>{
  private data=new Uint8Array();
  private size=0;
  len(){return this.size;}
  at(i:I){
    if(usize(i)>=this.len())throw RangeError("byte index");
    return new ByteSlot<T>(this.data,i);
  }
  resize(n:number,value:T){
    const old=this.data,bytes=new Uint8Array(usize(n));
    bytes.set(old.subarray(0,n));
    if(value!==0&&n>old.length)bytes.fill(value,old.length);
    this.size=n;this.data=bytes;
  }
  fill(value:T){const bytes=this.data;for(let i=0;i<this.size;i++)bytes[i]=value;}
}
export class ByteIndexVec<I extends number,T extends number>{
  readonly raw=new ByteRows<I,T>();
}

export class Popped<T extends {}>{
  constructor(private value:T|null){}
  unwrap_or_default(make:new()=>T){return this.value===null?new make():this.value;}
}
// Keep separate array allocation sites for pooled objects and dense keys.
// Native AOT otherwise widens a numeric row to a mixed object/number array.
export class PoolRows<T extends object>{
  private records:T[]=[];
  pop(){return new Popped(this.records.pop()??null);}
  len(){return this.records.length;}
  push(value:T){this.records.push(value);}
}
export function prefix<T extends number>(buf:T[],n:number){
  if(usize(n)>buf.length)throw RangeError("slice length");
  const slice:T[]=[];
  for(let i=0;i<n;i++)slice.push(buf[i]);
  return slice;
}
export class ReusableVec<T extends number>{
  readonly raw:T[]=[];
  is_empty(){return this.raw.length===0;}
  len(){return this.raw.length;}
  push(item:T){this.raw.push(item);}
  clear(){this.raw.length=0;}
  extend_from_slice(rows:readonly T[]){
    const n=rows.length;
    for(let i=0;i<n;i++)this.raw.push(rows[i]);
  }
}
