import {usize} from "./collection-map";
import {Indices,Key} from "./collection-indexed";

export type Idx<S extends string=never>=[S] extends [never]?number:number&{readonly id:S};
export const Idx={new<N extends number>(n:number){return usize(n) as N;}};
class Newtype<K extends number> extends Key<K>{
  readonly layout:IndexLayout;
  constructor(max:number){super(max);this.layout={bytes:4,niches:usize(0xffff_ffff-max)};}
  from_u32(value:number){return this.new(value);}
  readonly ZERO=this.new(0);
  from_usize(value:number){return this.new(value);}
}
export function newtype_index<K extends number>(max:number){return new Newtype<K>(max);}
export function min<N extends number>(a:N,b:N){return Math.min(a,b) as N;}
export function identity<T>(a:T){return a;}
export class Vec<T extends number>{
  static of<T extends number>(value:T){const v=Vec.new<T>();v.push(value);return v;}
  extend(values:Iterable<T>){for(const value of values)this.push(value);}
  private data:T[]=[];
  static new<T extends number>(){return new Vec<T>();}
  clone(){const v=new Vec<T>();v.data=this.data.slice();return v;}
  push(n:T){this.data.push(n);}
  pop(){return this.data.pop();}
  last(){if(!this.data.length)throw RangeError("empty vector");return this.data[this.data.length-1];}
  is_empty(){return this.data.length===0;}
  iter(){return this.data;}
  array_windows(){return new Windows(this.data);}
}
class Windows<T extends number>{
  constructor(private data:T[]){}
  *rev():Generator<[T,T]>{for(let i=this.data.length-2;i>=0;i--)yield [this.data[i],this.data[i+1]];}
}
export namespace smallvec {
  export type SmallVec<A extends [number,number]>=Vec<A[0]>;
  export function smallvec<T extends number>(n:T){const a=Vec.new<T>();a.push(n);return a;}
}
class IndexRange<I extends number>{
  constructor(private pos:number,private end:number,private key:(n:number)=>I){}
  next(){return this.pos>=this.end?undefined:this.key(this.pos++);}
  *[Symbol.iterator](){while(this.pos<this.end)yield this.key(this.pos++);}
}
class ReversedInterval<T extends number>{
  constructor(private start:T,private end:T){}
  next():IteratorResult<T>{
    return this.end>this.start?{done:false,value:--this.end as T}:{done:true,value:undefined};
  }
  *[Symbol.iterator](){while(this.end>this.start)yield --this.end as T;}
  collect(){return Array.from(this);}
}
class Interval<T extends number>{
  count(){return Math.max(0,this.end-this.start);}
  size_hint(){const n=this.count();return [n,n] as const;}
  constructor(public start:T,public end:T){}
  map<U extends number>(key:(n:number)=>U){return new IndexRange(this.start,this.end,key);}
  clone(){return new Interval(this.start,this.end);}
  rev(){return new ReversedInterval(this.start,this.end);}
  collect(){return Array.from(this);}
  *[Symbol.iterator](){for(let i=this.start;i<this.end;i++)yield i;}
}
export type Range<T extends number>=Interval<T>;
export function Range<T extends number>(lo:T,hi:T){return new Interval(lo,hi);}
export type IndexSlice<I extends number,T extends number>=Indices<I,T>;
// Only unsigned integer entries are accepted. -1 denotes an absent
// element in storage and is decoded to None on every public read.
export class Nullable<I extends number,T extends number>{
  clone(){const out=new Nullable<I,T>(this.data.length);out.data.set(this.data);return out;}
  private data:Float64Array;
  private constructor(n:number){this.data=new Float64Array(n);}
  static from_elem_n<I extends number,T extends number>(v:null|T,n:number){
    const result=new Nullable<I,T>(n);
    result.data.fill(v===null?-1:usize(v));
    return result;
  }
  len(){return this.data.length;}
  at(i:I){
    if(usize(i)>=this.len())throw RangeError("bad index");
    const v=this.data[Number(i)];return v<0?null:v as T;
  }
  set(i:I,n:T|null){
    if(usize(i)>=this.len())throw RangeError("bad index");
    this.data[Number(i)]=n===null?-1:usize(n);
  }
  *iter(){for(let i=0;i<this.len();i++)yield this.at(i as I);}
  *iter_enumerated():Generator<[I,T|null]>{
    for(let i=0;i<this.len();i++)yield [i as I,this.at(i as I)];
  }
}
export class Buckets<I extends number,T extends number>{
  private data:Vec<T>[]=[];
  static from_elem_n<I extends number,T extends number>(v:Vec<T>,n:number){
    let result=new Buckets<I,T>();
    for(let i=0;i<n;i++)result.data.push(v.clone());
    return result;
  }
  at(i:I){const a=this.data,j=i>>>0;if(j!==i||j>=a.length)throw RangeError("bad index");return a[j];}
}
// Mutable interval rows and general object rows use separate allocation
// sites so Bun retains their distinct shapes through indexed mutation.
export class Objects<I extends number,T>{
  private data:T[]=[];
  static from_elem<I extends number,T extends {clone():T}>(v:T,u:{len():number}){
    let result=new Objects<I,T>();
    for(let i=0;i<u.len();i++)result.data.push(v.clone());
    return result;
  }
  at(i:I){const a=this.data,j=i>>>0;if(j!==i||j>=a.length)throw RangeError("bad index");return a[j];}
  iter_mut(){return this.data;}
}
export class Intervals<I extends number,T>{
  private data:T[]=[];
  static from_elem<I extends number,T extends {clone():T}>(v:T,u:{len():number}){
    let result=new Intervals<I,T>();
    for(let i=0;i<u.len();i++)result.data.push(v.clone());
    return result;
  }
  at(i:I){const a=this.data,j=i>>>0;if(j!==i||j>=a.length)throw RangeError("bad index");return a[j];}
  iter_mut(){return this.data;}
}

// The verified pattern_type!(u32 is 0..=max) leaves one niche per
// excluded scalar. Only model Options through the first explicit tag.
type IndexLayout={bytes:number;niches:number};
type HasLayout={layout:IndexLayout};
export function indexOption(type:HasLayout):HasLayout{
  const {bytes,niches}=type.layout;
  if(bytes!==4)throw RangeError("unverified nested explicit tag");
  return {layout:niches?{bytes,niches:niches-1}:{bytes:8,niches:0}};
}
export function size_of(type:HasLayout){return type.layout.bytes;}
