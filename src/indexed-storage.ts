// Idx values represented by JS numbers. A checked index is distinct from
// Array.at: negatives never count from the end and missing elements panic.
import {u32} from "./compat";
export {assert_eq,debug_assert,debug_assert_eq} from "./compat";

export type Idx=number;
export const Ordering = { Less:-1, Equal:0, Greater:1 } as const;
export type Ordering = typeof Ordering[keyof typeof Ordering];
export const Ord={
  max<T extends {max(b:T):T}>(a:T,b:T):T {return a.max(b);},
  cmp(a:number,b:number){return a<b?Ordering.Less:a>b?Ordering.Greater:Ordering.Equal;},
};
export const mem={
  swap<T>(a:T,b:T):[T,T]{return [b,a];},
};
export function assert_ne(a:number,b:number){
  if(a===b)throw Error("assertion failed: values are equal");
}

function update<T,K extends keyof T>(row:T,field:K,amount:number){
  const value=row[field];
  if(typeof value!=="number")throw TypeError("expected u32");
  // Generated rows have plain scalar fields. Check overflow before
  // executing the original +=, even when reached via a reducer.
  u32(value+amount);
  (row[field] as number)+=amount;
}

export class Indexed<I extends Idx,T>{
  readonly raw:T[]=[];
  static from_fn_n<I extends Idx,T>(f:(key:I)=>T,n:number){
    u32(n);
    const rows=new Indexed<I,T>();
    for(let i=0;i<n;i++)rows.raw.push(f(i as I));
    return rows;
  }
  len(){return this.raw.length;}
  at(key:I):T{
    const data=this.raw,i=key>>>0;
    if(i!==key||i>=data.length)throw RangeError("index out of bounds");
    return data[i];
  }
  add<K extends keyof T>(key:I,field:K,amount:number){update(this.at(key),field,amount);}
  indices(){return new Indices<I>(this.raw.length);}
}

// An indices() iterator borrows no elements. Its length is fixed before
// mapping, and each call to the closure can mutate the original vector.
class Indices<I extends Idx>{
  constructor(private readonly length:number){}
  map<T>(f:(key:I)=>T){return new Mapped(this.length,f);}
}
class Mapped<I extends Idx,T>{
  constructor(private readonly length:number,private readonly f:(key:I)=>T){}
  collect(){
    const rows=new Collected<I,T>();
    for(let i=0;i<this.length;i++)rows.raw.push(this.f(i as I));
    return rows;
  }
}

// A mapping can turn record entries into scalars. Keep independent
// allocation sites so Bun can prove the element type of the input.
class Collected<I extends Idx,T> implements Indexed<I,T>{
  readonly raw:T[]=[];
  len(){return this.raw.length;}
  at(key:I):T{
    const data=this.raw,i=key>>>0;
    if(i!==key||i>=data.length)throw RangeError("index out of bounds");
    return data[i];
  }
  add<K extends keyof T>(key:I,field:K,amount:number){update(this.at(key),field,amount);}
  indices(){return new Indices<I>(this.raw.length);}
}
