// A chain stores optional head indices separately from its append-only
// nodes. Copy the numeric bound once and keep the key brand at type level.
import {Nullable} from "./collection-ordered";
import type {Key} from "./collection-indexed";

class Nodes<K extends number,V>{
  private rows:V[]=[];
  constructor(private readonly max:number){}
  push(v:V){
    const n=this.rows.length as K;
    if(n>this.max)throw RangeError("index out of range");
    this.rows.push(v);
    return n;
  }
  at(key:K){
    const rows=this.rows,i=key>>>0;
    if(i!==key||i>=rows.length)throw RangeError("index out of range");
    return rows[i];
  }
}
export type Lists<K extends number,V>=[V] extends [number|null]?Nullable<K,Extract<V,number>>:Nodes<K,V>;
export const Lists={
  new<K extends number,V>(key:Key<K>){return new Nodes<K,V>(key.max);},
  from_elem<K extends number,V extends number|null>(v:V,rows:readonly unknown[]){
    return Nullable.from_elem_n<K,Extract<V,number>>(v as null|Extract<V,number>,rows.length);
  }
};
// Advance before yielding. A consumer that stops early can resume from
// the successor, including when the next valid index is zero.
class Mapped<T extends number,U>{
  constructor(private item:T|null,private step:(n:T)=>T|null,private f:(n:T)=>U){}
  *[Symbol.iterator](){
    while(this.item!==null){
      const n=this.item;
      this.item=this.step(n);
      yield this.f(n);
    }
  }
}
export function successors<T extends number>(first:T|null,step:(n:T)=>T|null){
  return {map<U>(f:(n:T)=>U){return new Mapped(first,step,f);}};
}
