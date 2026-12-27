import {usize,Iterator} from "./collection-map";
import type {Idx} from "./indexed-storage";
export class Key<N extends Idx>{
  constructor(private readonly max:number){}
  new(n:usize){if(n>this.max)throw RangeError("index out of range");return usize(n) as N;}
}
export const Usize=new Key<number>(Number.MAX_SAFE_INTEGER),U32=new Key<number>(4294967295);
class Index{
  constructor(private n:usize){}
  index(){return Number(this.n);}
  plus(delta:usize){return usize(this.index()+delta);}
}
export function I(n:usize){return new Index(n);}
export class Indices<K extends number,T extends number>{
  private raw:Float64Array;
  private size=0;
  private constructor(cap:number,private key:Key<K>){this.raw=new Float64Array(cap);}
  static with_capacity<K extends number,T extends number>(cap:number,key:Key<K>){
    usize(cap);
    return new Indices<K,T>(cap,key);
  }
  static from_elem_n<K extends number,T extends number>(v:T,n:number){
    const result=new Indices<K,T>(usize(n),new Key<K>(Number.MAX_SAFE_INTEGER));
    result.raw.fill(v);result.size=n;
    return result;
  }
  static from_fn_n<K extends number,T extends number>(f:(v:K)=>T,n:number,key:Key<K>){
    key.new(n);
    const result=new Indices<K,T>(n,key);
    for(let i=0;i<n;i++)result.raw[i]=f(key.new(i));
    result.size=n;
    return result;
  }
  clone(){
    const result=new Indices<K,T>(this.size,this.key);
    result.raw.set(this.raw.subarray(0,this.size));result.size=this.size;
    return result;
  }
  *iter_enumerated():Generator<[K,T]>{
    this.key.new(this.size);
    for(let i=0;i<this.size;i++)yield [this.key.new(i),this.raw[i] as T];
  }
  len(){return this.size;}
  at(i:number){
    if(this.key.new(i)>=this.size)throw RangeError("out of bounds");
    return this.raw[Number(i)] as T;
  }
  set(i:K,n:T){
    if(this.key.new(i)>=this.size)throw RangeError("out of bounds");
    this.raw[Number(i)]=n;
  }
  push(n:T){
    const i=this.key.new(this.size);
    if(this.size===this.raw.length){
      const next=new Float64Array(Math.max(4,this.size*2));
      next.set(this.raw);this.raw=next;
    }
    this.raw[this.size++]=n;
    return i;
  }
  pop(){if(this.size>0)return this.raw[--this.size];}
}
type Pair=[number,number];
class Items<T> {
  constructor(private values:T[]){}
  map<U>(fn:(v:T)=>U):Cursor<U>{return new Mapped(this.values,fn,undefined);}
  map_checked<U>(fn:(v:T)=>U):Cursor<U>{return new Mapped(this.values,undefined,fn);}
}
class Slice<T extends number>{
  constructor(readonly items:T[],readonly start:usize,readonly end:usize){}
  iter(){return new Iterator(this.items).range(this.start,this.end);}
  [Symbol.iterator](){return this.toArray().values();}
  toArray(){return this.items.slice(this.start,this.end);}
}
function cmp([a,b]:Pair,[x,y]:Pair){return Number(a)-Number(x)||Number(b)-Number(y);}
export class List<T extends Pair|number>{
  constructor(private data:T[]=[]){}
  static with_capacity<T extends number>(cap:number){usize(cap);return new List<T>();}
  len(){return this.data.length;}
  extend(items:Cursor<T>){for(const item of items)this.data.push(item);}
  iter(){return new Items(this.data);}
  sort(this:List<Pair>){this.data.sort(cmp);}
  sort_by_key(this:List<Pair>,key:(a:Pair)=>Pair){this.data.sort((a,b)=>cmp(key(a),key(b)));}
  slice<N extends number>(this:List<N>,start:usize,end:usize){
    if(usize(start)>usize(end)||Number(end)>this.len())throw RangeError("invalid range");
    return new Slice(this.data,start,end);
  }
}
export interface Cursor<T> extends Iterable<T>{
  enumerate():Iterable<[number,T]>;
}
// The translator permits batching only a pure projection of one tuple
// field when the receiving iterator is consumed completely. A checked
// conversion runs exactly once per next step and can fail at that step.
class Mapped<T,U> implements Cursor<U>{
  private i=0;
  constructor(private values:T[],private fn:((v:T)=>U)|undefined, private checked:((v:T)=>U)|undefined){}
  private batch?:U[];
  private advance(){
    if(this.checked)return this.checked(this.values[this.i++]);
    const data=this.batch??=this.values.map(this.fn!);
    return data[this.i++];
  }
  *enumerate():Generator<[number,U]>{let i=0;while(this.i<this.values.length)yield [i++,this.advance()];}
  *[Symbol.iterator](){while(this.i<this.values.length)yield this.advance();}
}
export function checkIndexed(actual:number|readonly number[],expected:number|readonly number[]){
  if(!Bun.deepEquals(actual,expected))throw Error("assertion failed");
}
