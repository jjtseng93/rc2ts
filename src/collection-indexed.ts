import {usize,Iterator} from "./collection-map";
import type {Idx} from "./indexed-storage";
export class Key<N extends Idx>{
  constructor(readonly max:number){}
  from_usize(value:usize){return this.new(value);}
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
  check_length(){this.key.new(this.size);}
  as_slice(){return this.raw.slice(0,this.size);}
  get(i:K){return new Element<T>(this.key.new(i)<this.size?this.at(i):undefined);}
  // A mapped integer range that repeats the same Copy value has an
  // exact size. Rust extends the raw vector without creating new keys.
  extend(items:{value:T;count:number}){
    const end=usize(this.size+usize(items.count));
    if(end>this.raw.length){
      const next=new Float64Array(Math.max(end,this.raw.length*2));
      next.set(this.raw);this.raw=next;
    }
    this.raw.fill(items.value,this.size,end);this.size=end;
  }
  iter(){
    const data=this.raw,size=this.size;let cursor=0;
    return {max(){
      let best:T|undefined;
      while(cursor<size){const item=data[cursor++] as T;if(best===undefined||item>best)best=item;}
      return new Element(best);
    }};
  }
  at(i:number){
    if(typeof i!=="number"||this.key.new(Number(i))>=this.size)throw RangeError("out of bounds");
    return this.raw[Number(i)] as T;
  }
  set(i:K,n:T){
    if(typeof i!=="number"||this.key.new(Number(i))>=this.size)throw RangeError("out of bounds");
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
  // Keep the closure bound to the mapped iterator when a generic
  // function forwards it as a trait object. Both cursors remain lazy.
  enumerate():Iterable<[number,U]>{
    const self=this;
    let i=0;
    return {*[Symbol.iterator](){while(self.i<self.values.length)yield [i++,self.advance()];}};
  }
  *[Symbol.iterator](){while(this.i<this.values.length)yield this.advance();}
}
export function checkIndexed(actual:number|readonly (number|null)[],expected:number|readonly (number|null)[]){
  if(!Bun.deepEquals(actual,expected))throw Error("assertion failed");
}

// Shared object slices and numeric vectors use the same checked key type.
// The iterator owns its cursor. Mapping is lazy until collection, and
// collect allocates the numeric result once from the known slice length.
export function repeat_n<T extends number>(value:T,count:number){return {value,count:usize(count)};}
export class IndexedRows<I extends number,T extends object>{
  constructor(private rows:readonly T[],private key:Key<I>){}
  // Check that the one-past-the-end index is representable, just like
  // IndexSlice.iter_enumerated. Do not visit an element until collect.
  iter_enumerated(){
    const end=this.len(),rows=this.rows,key=this.key;
    let cursor=0;
    return {
      filter(test:(pair:[I,T])=>boolean){
        return {count(){
          let n=0;
          while(cursor<end){
            const i=cursor++;
            if(test([key.new(i),rows[i]]))n++;
          }
          return n;
        }};
      },
      filter_map<U extends {}>(visit:(pair:[I,T])=>U|null){
        return {collect(){
          const result:U[]=[];
          while(cursor<end){
            const i=cursor++;
            const item=visit([key.new(i),rows[i]]);
            if(item!==null)result.push(item);
          }
          return result;
        }};
      }
    };
  }
  values(){return this.rows;}
  len(){this.key.new(this.rows.length);return this.rows.length;}
  at(index:I){const items=this.rows,i=index>>>0;if(i!==index||i>=items.length)throw RangeError("bad index");return items[i];}
  iter(){
    const rows=this.rows,key=this.key;
    return {
      map<U extends number>(f:(v:T)=>U){
        let next=0;
        return {collect(){
          const result=Indices.with_capacity<I,U>(rows.length-next,key);
          while(next<rows.length)result.push(f(rows[next++]));
          return result;
        }};
      }
    };
  }
}

export class Element<T>{
  constructor(private item:T|undefined){}
  unwrap(){if(this.item===undefined)throw RangeError("None");return this.item;}
  unwrap_or(fallback:T){return this.item===undefined?fallback:this.item;}
}
export function iter_enumerated<K extends number,T extends number>(vec:Indices<K,T>){
  let end=vec.len();
  vec.check_length();
  return {
    rfind(f:(pair:[K,T])=>boolean){
      while(end>0){
        const i=--end;
        const entry:[K,T]=[i as K,vec.at(i)];
        if(f(entry))return new Element<[K,T]>(entry);
      }
      return new Element<[K,T]>(undefined);
    }
  };
}

// Stable in-place filter. On panic leave the failing element and the unvisited suffix intact.
export function retainRows<T extends object>(data:T[],test:(entry:T)=>boolean){
  let read=0,write=0;
  try{
    for(;read<data.length;read++)if(test(data[read])){
      if(write<read)data.copyWithin(write,read,read+1);
      write++;
    }
  }finally{
    if(write<read)data.splice(write,read-write);
  }
}

// Move object references in index order, without cloning their payloads.
// A native Map avoids unchecked sparse reads in AOT. No removal API is
// exposed, so the integer keys always form one contiguous range.
// The keys are a snapshot of the length. Clones advance independently,
// and traversal in either direction consumes the same remaining range.
export class RowKeys<K extends number>{
  constructor(private key:Key<K>,private first:number,private end:number){}
  next(){return this.first<this.end?this.key.new(this.first++):null;}
  next_back(){return this.first<this.end?this.key.new(--this.end):null;}
  len(){return this.end-this.first;}
  clone():RowKeys<K>{return new RowKeys(this.key,this.first,this.end);}
  *[Symbol.iterator]():Generator<K>{
    for(let i=this.next();i!==null;i=this.next())yield i;
  }
}
export class RowSlots<K extends number,V>{
  private slots=new Map<number,V>();
  constructor(private key:Key<K>,rows:V[]){for(const item of rows)this.slots.set(this.slots.size,item);}
  is_empty(){return this.slots.size===0;}
  private offset(i:K){
    if(this.key.new(i)>=this.slots.size)throw RangeError("index out of bounds");
    return Number(i);
  }
  at(i:K){return this.slots.get(this.offset(i))!;}
  set(i:K,value:V){this.slots.set(this.offset(i),value);}
  indices(){return new RowKeys(this.key,0,Number(this.key.new(this.slots.size)));}
  *iter_enumerated():Generator<[K,V]>{
    this.key.new(this.slots.size);
    for(const [i,v] of this.slots.entries())yield [this.key.new(i),v];
  }
}
