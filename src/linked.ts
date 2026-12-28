import {usize as checked} from "./collection-map";
export type usize=number;
export const usize={MAX:0xffff_ffff_ffff_ffffn};
export type Debug=number|string|bigint|boolean|{debug():string};
export type PartialEq=number|string|bigint|boolean;
export {type bool,type Option,Some,None,debug_assert,assert,assert_eq} from "./compat";
export {DenseBitSet} from "./bit_set";
import {HashMap} from "./hash-storage";
export {HashMap,HashSet} from "./hash-storage";
export {should_panic} from "./c-bytes";
export {panic} from "./c-bytes";
export {HashTable} from "./collection-hash-entry";
export {type Borrow,type BorrowMut,PhantomData,clone,FxHashMap,Snapshot,type Rollback,type UndoLogs,VecLog} from "./undo-log";
export {u32} from "./compat";
export {quoted} from "./host-numbers";

// An optional structured sink keeps the original pattern and arguments.
// Optional calls skip payload evaluation completely with no sink.
type Event={pattern:string;args:unknown[]};
let events:Event[]|undefined;
export function captureDebug(target?:Event[]){events=target;}
export function debug(pattern:string){
  const sink=events;
  if(sink)return (...args:unknown[])=>{sink.push({pattern,args});};
}

// A mutable Option borrow aliases its original cell. Replacement returns
// the previous cell and allocates a distinct slot for the new value.
export class Ref<T>{
  constructor(public value:T){}
}
export class Slot<T>{
  private constructor(private ref:Ref<T>|null){}
  static none<T>(){return new Slot<T>(null);}
  is_none(){return !this.ref;}
  replace(value:T){
    const old=new Slot(this.ref);
    this.ref=new Ref(value);
    return old;
  }
  unwrap(){if(!this.ref)throw Error("empty slot");return this.ref.value;}
  as_ref(){return this;}
  as_mut(){return new Borrow(this.ref);}
}
class Borrow<T>{
  constructor(private readonly ref:Ref<T>|null){}
  unwrap(){if(!this.ref)throw Error("empty slot");return this.ref;}
}
export interface Idx{index():usize;}
export type Slice<T>=Pick<ArrayVec<T>,"iter"|"at"|"len">;
export type IndexSlice<K extends Idx,T>=Pick<IndexVec<K,T>,"iter"|"at"|"len">;
export class IndexVec<K extends Idx,T>{
  private rows:T[]=[];
  static new<K extends Idx,T>(){return new IndexVec<K,T>();}
  static with_capacity<K extends Idx,T>(n:number){checked(n);return new IndexVec<K,T>();}
  len(){return this.rows.length;}
  at(k:K){const n=checked(k.index());if(n>=this.len())throw RangeError("index");return this.rows[n>>>0];}
  ensure_contains_elem(k:K,fill:()=>T){const n=checked(k.index());while(this.len()<=n)this.rows.push(fill());return this.at(k);}
  iter(){return new IndexItems(this.rows);}
}

class Last<T>{
  constructor(private readonly present:boolean,private readonly value:T|undefined){}
  map_or<U>(fallback:U,fn:(item:T)=>U):U{return this.present?fn(this.value as T):fallback;}
}
// A Vec used as a traversal stack and a Vec used as indexed record
// storage need distinct AOT allocation sites for their element arrays.
export class Vec<T>{
  clear(){this.data.length=0;}
  private data:T[]=[];
  static new<T>(){return new Vec<T>();}
  static with_capacity<T>(n:number){checked(n);return new Vec<T>();}
  static of<T>(value:T){const v=new Vec<T>();v.push(value);return v;}
  len(){return this.data.length;}
  at(i:usize|bigint){const n=checked(Number(i));if(n>=this.len())throw RangeError("index");return this.data[n];}
  push(x:T){this.data.push(x);}
  pop(){return this.data.pop()??null;}
  last(){return new Last<T>(this.data.length>0,this.data[this.data.length-1]);}
  iter(){return new Items(this.data);}
}
export class Stack<T>{
  private data:T[]=[];
  static new<T>(){return new Stack<T>();}
  push(v:T){this.data.push(v);}
  pop(){const v=this.data.pop();if(v===undefined)throw RangeError("empty");return v;}
  is_empty(){return this.data.length===0;}
}
export interface Iterator<T extends {}> extends Iterable<T>{
  next():T|null;
  map<U extends {}>(fn:(item:T)=>U):Iterator<U>;
  all(test:(item:T)=>boolean):boolean;
}
export abstract class Iter<T extends {}> implements Iterator<T>{
  abstract next():T|null;
  map<U extends {}>(fn:(item:T)=>U):Iterator<U>{return new MapIter(this,fn);}
  all(test:(item:T)=>boolean){
    for(let item=this.next();item!==null;item=this.next())if(!test(item))return false;
    return true;
  }
  *[Symbol.iterator](){for(let item=this.next();item!==null;item=this.next())yield item;}
}
class MapIter<T extends {},U extends {}> extends Iter<U>{
  constructor(private base:Iterator<T>,private fn:(item:T)=>U){super();}
  next(){
    const v=this.base.next();
    if(v===null)return null;
    // Several different projections may run over the same iterator.
    // The builtin can dispatch all of them. Map exactly the current
    // element so a stopped consumer never advances the source twice.
    const [mapped]=[v].map(this.fn);
    return mapped;
  }
}
export function into_iter<T extends {}>(first:T|null){return new Once(first);}
class Once<T extends {}>{
  constructor(private first:T|null){}
  chain(rest:Iterator<T>){return new Chain(this.first,rest);}
}
class Chain<T extends {}>{
  constructor(private first:T|null,private rest:Iterator<T>){}
  [Symbol.iterator](){return this;}
  next():IteratorResult<T>{
    const v=this.first===null?this.rest.next():this.first;
    this.first=null;
    return v===null?{done:true,value:undefined}:{done:false,value:v};
  }
}

export function put<T>(pair:[T,T],i:number,value:T){
  if(i===0||i===1)pair.splice(i,1,value);
  else throw Error("index");
}
export function get<T>(pair:[T,T],i:number){
  if(i===0)return pair[0];
  if(i===1)return pair[1];
  throw Error("index");
}
export function at<T>(a:T[],idx:number|bigint){
  const i=Number(idx)>>>0;if(i!==Number(idx)||i>=a.length)throw RangeError("bad index");
  return a[i];
}

// Keep enumerate/map lazy even when all() stops at the first false.
// IndexVec and Vec use separate callback sites so Bun can infer both
// argument types and the callback target through the collection.
class NestedSequence<T,U extends {},V extends {}>{
  constructor(private source:SequenceMap<T,U>,private fn:(item:U)=>V){}
  next(){const item=this.source.next();return item===null?null:this.fn(item);}
  collect():V[]{
    const values:V[]=[];
    for(let value=this.next();value!==null;value=this.next())values.push(value);
    return values;
  }
}
class SequenceMap<T,U extends {}>{
  map<V extends {}>(fn:(item:U)=>V){return new NestedSequence(this,fn);}
  private i=0;
  constructor(private data:T[],private project:(item:T)=>U){}
  next(){return this.i<this.data.length?this.project(this.data[this.i++]):null;}
}
class Items<T>{
  map<const U extends {}>(fn:(item:T)=>U){return new SequenceMap(this.data,fn);}
  constructor(private data:T[]){}
  enumerate(){return new Enumerate(this.data);}
  *[Symbol.iterator](){for(const v of this.data)yield v;}
}
class Enumerate<T>{
  constructor(private data:T[]){}
  rev(){return new ReverseEntries(this.data);}
  map<U extends {}>(fn:(i:number,v:T)=>U){return new EnumeratedMap(this.data,fn);}
}
// enumerate().rev() preserves the original forward index. Avoid
// reversing the input, materializing tuples or visiting skipped values
// before the consumer asks for the next element.
class ReverseEntries<T>{
  constructor(private readonly data:readonly T[]){}
  filter_map<U extends {}>(fn:(index:number,value:T)=>U|null){
    return new ReverseFilter(this.data,fn);
  }
}
class ReverseFilter<T,U extends {}> extends Iter<U>{
  private end:number;
  constructor(private readonly data:readonly T[],private readonly fn:(index:number,value:T)=>U|null){
    super();this.end=data.length;
  }
  next():U|null{
    while(this.end){
      const index=--this.end;
      const value=this.fn(index,this.data[index]);
      if(value!==null)return value;
    }
    return null;
  }
}
class EnumeratedMap<T,U extends {}> extends Iter<U>{
  private i=0;
  constructor(private data:T[],private fn:(i:number,v:T)=>U){super();}
  next(){if(this.i>=this.data.length)return null;const i=this.i++;return this.fn(i,this.data[i]);}
  all(test:(item:U)=>boolean){
    for(let item=this.next();item!==null;item=this.next())if(!test(item))return false;
    return true;
  }
}

class Present<T,U extends {}>{
  collect():U[]{
    const values:U[]=[];
    for(let value=this.next();value!==null;value=this.next())values.push(value);
    return values;
  }

  private i=0;
  constructor(private data:T[],private project:(item:T)=>Slot<U>){}
  next(){
    while(this.i<this.data.length){
      const slot=this.project(this.data[this.i++]);
      if(!slot.is_none())return slot.unwrap();
    }
    return null;
  }
}
class IndexItems<T>{
  filter_map<U extends {}>(fn:(item:T)=>Slot<U>){return new Present(this.data,fn);}
  constructor(private data:T[]){}
  enumerate(){return new IndexEnumerate(this.data);}
  *[Symbol.iterator](){for(const v of this.data)yield v;}
}
class IndexEnumerate<T>{
  constructor(private data:T[]){}
  map<U extends {}>(fn:(i:number,v:T)=>U){return new IndexEnumeratedMap(this.data,fn);}
}
class IndexEnumeratedMap<T,U extends {}> extends Iter<U>{
  map<V extends {}>(fn:(item:U)=>V):Iterator<V>{return new NestedMap(this,fn);}
  private i=0;
  constructor(private data:T[],private fn:(i:number,v:T)=>U){super();}
  next(){if(this.i>=this.data.length)return null;const i=this.i++;return this.fn(i,this.data[i]);}
  all(test:(item:U)=>boolean){
    for(let item=this.next();item!==null;item=this.next())if(!test(item))return false;
    return true;
  }
}
export class ArrayVec<T,N extends number=number>{
  private data:T[]=[];
  constructor(readonly cap?:N){
    if(cap!==undefined&&(!Number.isSafeInteger(cap)||cap<0||cap>0xffff_ffff))throw RangeError("invalid ArrayVec capacity");
  }
  static new<T,N extends number=number>(cap?:N){return new ArrayVec<T,N>(cap);}
  is_empty(){return this.data.length===0;}
  clear(){this.data.length=0;}
  static with_capacity<T>(n:number){checked(n);return new ArrayVec<T>();}
  static of<T>(value:T){const v=new ArrayVec<T>();v.push(value);return v;}
  len(){return this.data.length;}
  at(i:usize|bigint){const n=checked(Number(i));if(n>=this.len())throw RangeError("index");return this.data[n>>>0];}
  push(x:T){
    if(this.cap!==undefined&&this.len()>=this.cap)throw RangeError("ArrayVec capacity exceeded");
    this.data.push(x);
  }
  pop(){return this.data.pop()??null;}
  iter(){return new Items(this.data);}
}

class ExactMap<T extends {},U extends {}> extends Iter<U>{
  constructor(private source:ExactSizeIterator<T>,private fn:(item:T)=>U){super();}
  next(){const item=this.source.next();return item===null?null:this.fn(item);}
  collect():U[]{
    const values:U[]=[];
    for(let value=this.next();value!==null;value=this.next())values.push(value);
    return values;
  }
}
export abstract class ExactSizeIterator<T extends {}> extends Iter<T>{
  map<U extends {}>(fn:(item:T)=>U):ExactMap<T,U>{return new ExactMap(this,fn);}
  abstract size_hint():[number,number|null];
  len(){
    const [n,m]=this.size_hint();
    if(n!==m)throw Error("invalid exact size");
    return n;
  }
}

// Keep projections over an indexed enumeration separate from generic
// iterators so the native compiler can see the base and payload types.
class NestedMap<T,U extends {},V extends {}> extends Iter<V>{
  constructor(private base:IndexEnumeratedMap<T,U>,private fn:(item:U)=>V){super();}
  next(){const v=this.base.next();return v===null?null:this.fn(v);}
}

// An Eq key with a unit enum tag and two unsigned 64-bit components.
// The tag and both words participate, independent of JS object identity.
export interface Fingerprinted {
  readonly kind:number;
  readonly key_fingerprint:readonly [bigint,bigint];
}
function keyOf(key:Fingerprinted){
  const [a,b]=key.key_fingerprint;
  return String(key.kind)+":"+String(a)+":"+String(b);
}
export class FingerprintMap<K extends Fingerprinted,V>{
  private entries=new Map<string,V>();
  static default<K extends Fingerprinted,V>(){return new FingerprintMap<K,V>();}
  insert(key:K,value:V){
    const id=keyOf(key),old=this.entries.get(id);
    this.entries.set(id,value);
    return old;
  }
  get(key:K){return this.entries.get(keyOf(key));}
}
export const unit=Object.freeze({debug(){return "()";}});
export type Unit=typeof unit;

// In a map constructor Default.default() selects the default hasher.
// The type alias also serves the borrowed generic trait in undo-log.
export type Default<T> = import("./undo-log").Default<T>;
export const Default={default(){return "FxBuildHasher" as const;}};
type Ops={len():number;clear():void;is_empty():boolean};
type Table=Ops&{capacity():number};
// Two-case enum storage and typed pattern binders. No eager branch
// evaluation, including when one arm has side effects.
export class Sum<A extends Ops,B extends Table>{
  constructor(readonly value:A|B){
    if(!(value instanceof HashMap)&&!(value instanceof ArrayVec))throw TypeError("invalid storage");
  }
  static Array<R>(f:(array:Ops)=>R){return f;}
  static Map<R>(f:(map:Table)=>R){return f;}
}
export function match<R>(self:Sum<Ops,Table>,a:(v:Ops)=>R,b:(v:Table)=>R){
  return self.value instanceof HashMap?b(self.value):a(self.value);
}
