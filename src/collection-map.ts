// A map whose values are vectors of Copy integers. A JS Map preserves
// equality for every admitted key (exact unsigned integer, no NaN). Look
// up the entry directly so duplicate edges remain separate in each bucket.
export type usize=number;
export function usize(n:number){
  if(!Number.isSafeInteger(n)||n<0)throw RangeError("usize exceeds the exact JS integer range");
  return n;
}
export function max(a:usize,b:usize):usize{return Math.max(usize(a),usize(b));}
export abstract class Iter<T extends number>{
  flat_map<U extends number>(read:(item:T)=>readonly U[]){return new NumberSlices(this,read);}
  abstract next():T|null;
  by_ref(){return this;}
  *filter(test:(value:T)=>boolean){
    for(let v=this.next();v!==null;v=this.next())if(test(v))yield v;
  }
  collect(){const data:T[]=[];for(let v=this.next();v!==null;v=this.next())data.push(v);return data;}
  *[Symbol.iterator](){
    for(let v=this.next();v!==null;v=this.next())yield v;
  }
}
export class Iterator<T extends number>{
  private offset=0;
  #end:number;
  constructor(private readonly values:readonly T[]){this.#end=values.length;}
  range(start:number,end:number){
    if(usize(start)>usize(end)||end>this.values.length)throw RangeError("invalid iterator range");
    this.offset=start;this.#end=end;return this;
  }
  by_ref(){return this;}
  *filter(test:(v:T)=>boolean){for(let v=this.next();v!==null;v=this.next())if(test(v))yield v;}
  *[Symbol.iterator](){for(let v=this.next();v!==null;v=this.next())yield v;}
  cloned(){return this;}
  copied(){return this;}
  count(){const n=this.#end-this.offset;this.offset=this.#end;return n;}
  // Result::Ok projected to Some, for let Ok(value) ... else branches
  // that discard the itertools error and its two mismatching values.
  all_equal_value():T|null{
    const first=this.next();
    if(first===null)return null;
    for(let v=this.next();v!==null;v=this.next())if(v!==first)return null;
    return first;
  }
  next_back():T|null{
    if(this.offset===this.#end)return null;
    return this.values[--this.#end];
  }
  reduce(f:(a:T,b:T)=>T):T|null{
    let acc=this.next();
    if(acc===null)return null;
    for(let v=this.next();v!==null;v=this.next())acc=f(acc,v);
    return acc;
  }
  any(fn:(v:T)=>boolean){for(let n=this.next();n!==null;n=this.next())if(fn(n))return true;return false;}
  next():T|null{
    if(this.offset===this.#end)return null;
    return Number(this.values[this.offset++]) as T;
  }
}
class Bucket<T extends number> {
  readonly values:T[]=[];
  push(value:T){this.values.push(value);}
  iter(){return new Iterator(this.values);}
}
class Entry<K extends number,T extends number>{
  constructor(private table:Map<K,Bucket<T>>,private key:K){}
  or_default(){
    let vec=this.table.get(this.key);
    if(!vec){vec=new Bucket<T>();this.table.set(this.key,vec);}
    return vec;
  }
}
export class FxHashMap<K extends number,V extends number[]>{
  private table=new Map<K,Bucket<V[number]>>();
  static default<K extends number,V extends number[]>(){return new FxHashMap<K,V>();}
  entry(key:K){return new Entry(this.table,usize(key) as K);}
  index(key:K){
    const value=this.table.get(key);
    if(!value)throw RangeError("no entry found for key");
    return value;
  }
}

class NumberSlices<T extends number,U extends number>{
  constructor(private input:Iter<T>,private read:(value:T)=>readonly U[]){}
  copied(){return this;}
  filter(test:(value:U)=>boolean){
    const {input,read}=this;
    let row:readonly U[]=[],pos=0;
    return {
      next():U|null{
        for(;;){
          if(pos>=row.length){
            const value=input.next();
            if(value===null)return null;
            row=read(value);pos=0;continue;
          }
          const item=row.at(pos++)!;
          if(test(item))return item;
        }
      },
      *[Symbol.iterator](){for(let n=this.next();n!==null;n=this.next())yield n;}
    };
  }
}
