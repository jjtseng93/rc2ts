// Native keys need compatible Rust Eq and JS identity. As for the existing
// Map/Set projections, the consumer checks that before translating a lookup.
// Construction does not inspect any key. The explicit hasher remains available
// for callers that need the hash itself, independently of native map storage.
// See LICENSE-RUST/rustc-hash-2.1.4 for the upstream license.
import {Cursor,Iter,type Iterator} from "./std-iter";
export {BTreeMap} from "./ordered-map";
export type {ident} from "./host-fragments";

// Identity only. No hash builder is created when a caller supplies a map.
declare const randomState:unique symbol;
export type RandomState={readonly [randomState]:true};

type Bytes=readonly number[]|Uint8Array;
const mask=0xffff_ffff_ffff_ffffn;
function word(n:number|bigint){
  if(typeof n==="number"&&!Number.isSafeInteger(n))throw RangeError("use bigint for an exact 64-bit word");
  return BigInt(n);
}
function mix(x:bigint,y:bigint){
  const product=x*y;
  return (product&mask)^(product>>64n);
}

// The 64-bit fast-wide-multiply branch of rustc-hash. Never read beyond
// the supplied slice. The final 16-byte window can overlap the last block.
function hashBytes(bytes:DataView){
  const n=bytes.byteLength;
  let left=0x243f6a8885a308d3n,right=0x13198a2e03707344n;
  if(n>=8){
    for(let i=0;i+16<n;i+=16){
      const next=mix(left^bytes.getBigUint64(i,true),0xa4093822299f31d0n^bytes.getBigUint64(i+8,true));
      left=right;
      right=next;
    }
    left^=bytes.getBigUint64(n<=16?0:n-16,true);
    right^=bytes.getBigUint64(n-8,true);
  }else if(n>=4){
    left^=BigInt(bytes.getUint32(0,true));
    right^=BigInt(bytes.getUint32(n-4,true));
  }else if(n){
    left^=BigInt(bytes.getUint8(0));
    right^=BigInt((bytes.getUint8(n-1)<<8)|bytes.getUint8(n>>1));
  }
  return mix(left,right)^BigInt(n);
}

export class FxHasher {
  private constructor(private state:bigint){}
  static default(){return new FxHasher(0n);}
  static with_seed(seed:number|bigint){return new FxHasher(word(seed)&mask);}
  clone(){return new FxHasher(this.state);}
  private add(value:bigint){this.state=((this.state+value)*0xf1357aea2e62a9c5n)&mask;}
  write(bytes:Bytes){
    // Use the same typed-array view for Uint8Array and Buffer. In
    // particular, keep a nonzero byte offset without copying the buffer.
    const view=bytes instanceof Uint8Array?bytes:new Uint8Array(bytes);
    const a=Uint8Array.prototype.subarray.call(view,0);
    this.add(hashBytes(new DataView(a.buffer,a.byteOffset,a.byteLength)));
  }
  write_u8(i:number){this.add(BigInt(i&255));}
  write_u16(i:number){this.add(BigInt(i&65535));}
  write_u32(i:number){this.add(BigInt(i>>>0));}
  write_u64(i:bigint){this.add(i);}
  write_u128(i:bigint){this.add(i&mask);this.add(i>>64n);}
  write_usize(i:number|bigint){this.add(word(i));}
  write_i8(i:number){this.write_u8(i);}
  write_i16(i:number){this.write_u16(i);}
  write_i32(i:number){this.write_u32(i);}
  write_i64(i:bigint){this.write_u64(i);}
  write_i128(i:bigint){this.write_u128(i);}
  write_isize(i:number|bigint){this.write_usize(i);}
  write_str(s:string){this.write(Buffer.from(s));this.write_u8(255);}
  write_length_prefix(n:number|bigint){this.write_usize(n);}
  finish(){return ((this.state<<26n)&mask)|(this.state>>38n);}
}
// A Hash implementation writes to the caller's hasher. Keep the public
// operations structural so a different hasher can observe the write order.
export type Hasher=Pick<FxHasher,Extract<keyof FxHasher,"write"|"finish"|`write_${string}`>>;

// The Hash witness is independent of the hasher instance. Reuse immutable
// primitive witnesses across generic callers and accept structural witnesses
// for user types. Equal JS representations can have different Rust widths.
export interface Hash<T>{hash(value:T,state:Hasher):void}
class ScalarHash<T>{
  constructor(private readonly kind:string){}
  hash(value:T,state:Hasher){
    if(typeof value==="number"){
      switch(this.kind){
        case "u8":return state.write_u8(value);
        case "u16":return state.write_u16(value);
        case "u32":return state.write_u32(value);
        case "i8":return state.write_i8(value);
        case "i16":return state.write_i16(value);
        case "i32":return state.write_i32(value);
        case "usize":return state.write_usize(value);
        case "isize":return state.write_isize(value);
      }
    }else if(typeof value==="bigint"){
      switch(this.kind){
        case "u64":return state.write_u64(value);
        case "u128":return state.write_u128(value);
        case "i64":return state.write_i64(value);
        case "i128":return state.write_i128(value);
        case "usize":return state.write_usize(value);
        case "isize":return state.write_isize(value);
      }
    }else if(typeof value==="string"){
      if(this.kind==="str")return state.write_str(value);
      if(this.kind==="char")return state.write_u32(value.codePointAt(0)!);
    }else if(typeof value==="boolean"&&this.kind==="bool")return state.write_u8(value?1:0);
    throw TypeError("invalid scalar Hash argument for "+this.kind);
  }
}
export const Hash={
  u8:new ScalarHash<number>("u8"),
  u16:new ScalarHash<number>("u16"),
  u32:new ScalarHash<number>("u32"),
  u64:new ScalarHash<bigint>("u64"),
  u128:new ScalarHash<bigint>("u128"),
  usize:new ScalarHash<number|bigint>("usize"),
  i8:new ScalarHash<number>("i8"),
  i16:new ScalarHash<number>("i16"),
  i32:new ScalarHash<number>("i32"),
  i64:new ScalarHash<bigint>("i64"),
  i128:new ScalarHash<bigint>("i128"),
  isize:new ScalarHash<number|bigint>("isize"),
  str:new ScalarHash<string>("str"),
  char:new ScalarHash<string>("char"),
  bool:new ScalarHash<boolean>("bool"),
} as const;
class Builder {
  default(){return this;}
  clone(){return this;}
  build_hasher(){return FxHasher.default();}
}
export type FxBuildHasher=Builder;
export const FxBuildHasher=new Builder();

type Identity=number|string|boolean|bigint;
class Stored<K,V>{
  constructor(readonly key:K,public value:V){}
  // Preserve a numeric lvalue when one mixed caller also writes vectors
  // and booleans. Only native number types use this accessor.
  get number(){
    if(typeof this.value!=="number")throw TypeError("not a number slot");
    return Number(this.value);
  }
  set number(v:number){
    if(typeof this.value!=="number"||typeof v!=="number")throw TypeError("not a number slot");
    this.value=v as V;
  }
}

// A vacant entry stores the evaluated key, but installs no slot until
// the initializer succeeds. Return the slot itself for &mut V, including
// primitive values that would otherwise become detached copies in JS.
class HashEntry<K,V>{
  constructor(private readonly data:Map<K|Identity,Stored<K,V>>,private readonly key:K,private readonly token:K|Identity){}
  private vacant(value:V){
    const slot=new Stored(this.key,value);
    this.data.set(this.token,slot);
    return slot;
  }
  or_insert(value:V){return this.data.get(this.token)??this.vacant(value);}
  or_insert_with(create:()=>V){return this.data.get(this.token)??this.vacant(create());}
  // A bound fn pointer and an inline closure keep distinct AOT call sites.
  or_insert_with_fn(create:()=>V){return this.data.get(this.token)??this.vacant(create());}
  or_default(create:()=>V){return this.data.get(this.token)??this.vacant(create());}
}
// Keep callback dispatch specific to hash entries. The mapped values
// remain lazy, including when a caller only consumes the first entry.
class HashEntries<K,V> extends Cursor<[K,V]>{
  private at=0;
  constructor(private pairs:[K,V][]){super();}
  len(){return this.pairs.length-this.at;}
  next(){return this.at<this.pairs.length?this.pairs[this.at++]:null;}
  override collect(){
    const remaining=this.at===0?this.pairs:this.pairs.slice(this.at);
    this.pairs=[];
    this.at=0;
    return remaining;
  }
  override map<U extends {}>(fn:(item:[K,V])=>U){return new MappedEntries(this,fn);}
}
class MappedEntries<K,V,U extends {}> extends Cursor<U>{
  constructor(private readonly input:HashEntries<K,V>,private readonly apply:(item:[K,V])=>U){super();}
  override next(){
    const v=this.input.next();
    return v===null?null:this.apply(v);
  }
  override collect(){
    const out:U[]=[];
    for(let v=this.input.next();v!==null;v=this.input.next())out.push(this.apply(v));
    return out;
  }
}
class MapStorage<K,V>{
  private readonly data=new Map<K|Identity,Stored<K,V>>();
  private projected=false;
  private token(key:K,id?:Identity,insert=false){
    if(!this.data.size){
      if(insert)this.projected=id!==undefined;
    }else if(this.projected!==(id!==undefined))throw TypeError("inconsistent hash key representation");
    return id??key;
  }
  iter(){
    const pairs:[K,V][]=[];
    for(const slot of this.data.values())pairs.push([slot.key,slot.value]);
    return new HashEntries(pairs);
  }
  into_iter(){return this.iter();}
  keys<U extends {}>(this:MapStorage<U,V>){
    const result:U[]=[];
    for(const slot of this.data.values())result.push(slot.key);
    return new Iter(result);
  }
  values<U extends {}>(this:MapStorage<K,U>){
    const result:U[]=[];
    for(const slot of this.data.values())result.push(slot.value);
    return new Iter(result);
  }
  len(){return this.data.size;}
  is_empty(){return this.data.size===0;}
  clear(){this.data.clear();}
  get(key:K,id?:Identity){return this.data.get(this.token(key,id))??null;}
  entry(key:K,id?:Identity){return new HashEntry(this.data,key,this.token(key,id,true));}
  contains_key(key:K,id?:Identity){return this.data.has(this.token(key,id));}
  index(key:K,id?:Identity):V{
    const slot=this.get(key,id);
    if(slot===null)throw RangeError("no entry found for key");
    return slot.value;
  }
  remove(key:K,id?:Identity){
    const token=this.token(key,id),old=this.data.get(token)??null;
    if(old!==null)this.data.delete(token);
    return old;
  }
  shift_remove(key:K,id?:Identity){return this.remove(key,id);}
  extend_iter(entries:Iterator<[K,V]>){
    for(let item=entries.next();item!==null;item=entries.next()){const [key,v]=item;this.insert(key,v);}
  }
  extend(entries:readonly (readonly [K,V])[]){
    for(const [key,item] of entries)this.insert(key,item);
  }
  insert(key:K,value:V){return this.put(key,this.token(key,undefined,true),value);}
  insert_key(key:K,id:Identity,value:V){return this.put(key,this.token(key,id,true),value);}
  private put(key:K,token:K|Identity,value:V){
    const old=this.data.get(token)??null;
    this.data.set(token,new Stored(old===null?key:old.key,value));
    return old;
  }
  get_index(index:number):[K,V]|null{
    let i=0;
    for(const slot of this.data.values())if(i++===index)return [slot.key,slot.value];
    return null;
  }
}
class SetStorage<T>{
  private readonly data=new Set<T>();
  private projected?:Map<Identity,T>;
  // Ordinary hash sets do not pay for ordinal access. Materialize the
  // insertion order on demand, and keep subsequent appends constant time.
  private slots?:{values:T[];positions:Map<T|Identity,number>};
  private order(){
    if(this.slots)return this.slots;
    const values:T[]=[],positions=new Map<T|Identity,number>();
    if(this.projected)for(const [id,item] of this.projected){
      positions.set(id,values.length);
      values.push(item);
    }
    for(const item of this.data){
      positions.set(item,values.length);
      values.push(item);
    }
    return this.slots={values,positions};
  }
  private verify(id?:Identity){
    if(id===undefined?this.projected?.size:this.data.size)throw TypeError("inconsistent set key representation");
  }
  iter<U extends {}>(this:SetStorage<U>){
    const result:U[]=[];
    if(this.projected)for(const key of this.projected.values())result.push(key);
    for(const key of this.data)result.push(key);
    return new Iter(result);
  }
  into_iter<U extends {}>(this:SetStorage<U>){return this.iter();}
  len(){return this.data.size+(this.projected?.size??0);}
  is_empty(){return this.len()===0;}
  clear(){this.data.clear();this.projected?.clear();this.slots=undefined;}
  contains(value:T,id?:Identity){
    this.verify(id);
    return id===undefined?this.data.has(value):this.projected?.has(id)??false;
  }
  remove(value:T,id?:Identity){
    this.verify(id);
    const removed=id===undefined?this.data.delete(value):this.projected?.delete(id)??false;
    if(removed)this.slots=undefined;
    return removed;
  }
  shift_remove(value:T,id?:Identity){return this.remove(value,id);}
  get_index(index:number){
    return Number.isInteger(index)&&index>=0&&index<this.len()?this.order().values[index]:null;
  }
  insert_full(value:T,id?:Identity):[number,boolean]{
    const inserted=this.insert(value,id);
    const index=this.order().positions.get(id===undefined?value:id);
    if(index===undefined)throw Error("missing index for inserted value");
    return [index,inserted];
  }
  extend_iter(items:Iterator<NonNullable<T>>){
    for(let item=items.next();item!==null;item=items.next())this.insert(item);
  }
  extend(items:readonly T[]){
    for(const item of items)this.insert(item);
  }
  insert(value:T,id?:Identity){
    this.verify(id);
    if(id!==undefined){
      const rows=this.projected??=new Map<Identity,T>();
      if(rows.has(id))return false;
      rows.set(id,value);
    }else{
      const size=this.data.size;
      this.data.add(value);
      if(size===this.data.size)return false;
    }
    if(this.slots){
      const {values,positions}=this.slots;
      positions.set(id===undefined?value:id,values.length);
      values.push(value);
    }
    return true;
  }
  get_full_mut2(value:T):[number,T]|null{
    this.verify();
    let i=0;
    for(const item of this.data){if(item===value)return [i,item];i++;}
    return null;
  }
  get_index_mut2(index:number){
    this.verify();
    let i=0;
    for(const item of this.data)if(i++===index)return item;
    return null;
  }
  retain2(keep:(item:T)=>boolean){this.verify();for(const item of this.data)if(!keep(item))this.remove(item);}
}
// Standard maps use host storage directly. The translator rejects methods
// that would observe the standard library's RandomState or hash output.
export type HashMap<K,V>=MapStorage<K,V>;
export const HashMap=class {
  static new<K,V>(){return new MapStorage<K,V>();}
  static default<K,V>(){return new MapStorage<K,V>();}
  static from<K,V>(entries:readonly (readonly [K,V])[]){return HashMap.from_iter(entries);}
  static from_iter<K,V>(entries:readonly (readonly [K,V])[]){
    const result=HashMap.new<K,V>();
    result.extend(entries);
    return result;
  }
};
export type HashSet<T>=SetStorage<T>;
export const HashSet=class {
  static new<T>(){return new SetStorage<T>();}
  static default<T>(){return new SetStorage<T>();}
  static from<T>(values:readonly T[]){return HashSet.from_iter(values);}
  static from_iter<T>(items:readonly T[]){
    const result=HashSet.new<T>();
    result.extend(items);
    return result;
  }
};
class NativeMap<K,V,S> extends MapStorage<K,V>{
  constructor(private readonly builder:S){super();}
  hasher(){return this.builder;}
}
class NativeSet<T,S> extends SetStorage<T>{
  constructor(private readonly builder:S){super();}
  hasher(){return this.builder;}
}
export type FxHashMap<K,V>=NativeMap<K,V,FxBuildHasher>;
export const FxHashMap=class {
  static default<K,V>(){return new NativeMap<K,V,FxBuildHasher>(FxBuildHasher.default());}
  static from_iter<K,V>(entries:readonly (readonly [K,V])[]){
    const result=FxHashMap.default<K,V>();
    result.extend(entries);
    return result;
  }
  static with_hasher<K,V>(builder:FxBuildHasher){return new NativeMap<K,V,FxBuildHasher>(builder);}
};
export type FxHashSet<T>=NativeSet<T,FxBuildHasher>;
export const FxHashSet=class {
  static default<T>(){return new NativeSet<T,FxBuildHasher>(FxBuildHasher.default());}
  static from_iter<T>(items:readonly T[]){
    const result=FxHashSet.default<T>();
    result.extend(items);
    return result;
  }
  static with_hasher<T>(builder:FxBuildHasher){return new NativeSet<T,FxBuildHasher>(builder);}
};

// Map and Set keep insertion order when replacing an existing key.
// shift_remove retains the order of the other keys. IndexMap::remove
// uses swap removal and cannot be translated to ordinary delete().
export type FxIndexMap<K,V>=NativeMap<K,V,FxBuildHasher>;
export const FxIndexMap=FxHashMap;
export type FxIndexSet<T>=NativeSet<T,FxBuildHasher>;
export const FxIndexSet=FxHashSet;

// Entries occur in type aliases. Keep the distinction between an occupied
// slot and a borrowed vacant key, including the original borrowing lifetime.
declare const loan:unique symbol;
interface Borrowed<$a,K>{readonly [loan]?:$a;key():K;}
interface Occupied<$a,K,V> extends Borrowed<$a,K>{get():V;insert(value:V):V;}
interface Vacant<$a,K,V> extends Borrowed<$a,K>{insert(value:V):V;into_key():K;}
export namespace std.collections.hash_map {
  export type Entry<$a,K,V>={Occupied:Occupied<$a,K,V>&{remove():V}}|{Vacant:Vacant<$a,K,V>};
}
export interface MutableValues<T>{
  get_full_mut2(value:T):[number,T]|null;
  get_index_mut2(index:number):T|null;
  retain2(keep:(item:T)=>boolean):void;
}
export namespace indexmap {
  export namespace map {
    export interface OccupiedEntry<$a,K,V> extends Occupied<$a,K,V>{index():number;swap_remove():V;shift_remove():V;}
    export type Entry<$a,K,V>={Occupied:OccupiedEntry<$a,K,V>}|{Vacant:Vacant<$a,K,V>&{index():number}};
  }
  export type IndexMap<K,V,S>=NativeMap<K,V,S>;
  export const IndexMap=class {static with_hasher<K,V,S>(builder:S){return new NativeMap<K,V,S>(builder);}};
  export type IndexSet<T,S>=NativeSet<T,S>;
  export const IndexSet=class {static with_hasher<T,S>(builder:S){return new NativeSet<T,S>(builder);}};
}
