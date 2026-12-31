// Native storage for Rust's ordered maps with derived enum ordering.
// Payloads here contain one or two unit enums with numeric discriminants.
type Tag={readonly tag:number;readonly v0:number;readonly v1?:number|undefined}
  | {readonly tag:number;readonly v0:undefined;readonly v1?:undefined};
type Key=number|string|bigint|boolean|Tag;

export function compare(a:Key,b:Key):number{
  if(typeof a==="string"&&typeof b==="string"){
    // JS compares UTF-16 code units. Rust compares the UTF-8 representation.
    return Buffer.compare(Buffer.from(a),Buffer.from(b));
  }
  if(typeof a==="bigint"&&typeof b==="bigint")return Number(a-b);
  if(typeof a==="boolean"&&typeof b==="boolean")return Number(a)-Number(b);
  if(typeof a==="number"&&typeof b==="number")return a-b;
  if((typeof a!=="number"&&typeof a!=="object")||(typeof b!=="number"&&typeof b!=="object"))
    throw TypeError("incompatible ordered keys");
  const [aTag,a0,a1]=parts(a),[bTag,b0,b1]=parts(b);
  return Number(aTag)-Number(bTag)||Number(a0)-Number(b0)||Number(a1)-Number(b1);
}
// Rust slice Ord is lexicographic. Each number here is an already
// verified unit discriminant in declaration order.
export function cmp_ordinals(a:readonly number[],b:readonly number[]){
  for(let i=0;i<a.length&&i<b.length;i++)if(a[i]!==b[i])return a[i]-b[i];
  return a.length-b.length;
}
export function equal_strings(a:readonly string[]|null,b:readonly string[]|null){
  if(a===null||b===null)return a===b;
  if(a.length!==b.length)return false;
  for(let i=0;i<a.length;i++)if(a[i]!==b[i])return false;
  return true;
}
function parts(key:number|Tag):[number,number,number]{
  if(typeof key==="object")return [key.tag,key.v0??0,key.v1??0];
  return [key,0,0];
}

// Borrow an existing vector. Repeated entry calls must observe prior
// appends, including when the caller constructed a fresh, equal enum key.
class VectorEntry<K extends Key,T>{
  constructor(readonly map:BTreeMap<K,T[]>,readonly key:K){}
  or_default(){
    let value=this.map.get(this.key);
    if(value===undefined){value=[];this.map.set(this.key,value);}
    const vector=value;
    return {value:vector,extend(items:readonly T[]){
      for(const item of items)vector.push(item);
    }};
  }
}

export class BTreeMap<K extends Key,V>{
  is_empty(){return this.storage.size===0;}
  private readonly storage=new Map<K,V>();
  static new<K extends Key,V>():BTreeMap<K,V>{return new BTreeMap<K,V>();}
  static default<K extends Key,V>(){return new BTreeMap<K,V>();}
  static from_iter<K extends Key,V>(entries:readonly [K,V][]){return BTreeMap.from(entries);}
  static from_cursor<K extends Key,V>(entries:{next():[K,V]|null}){
    const tree=new BTreeMap<K,V>();
    tree.extend_iter(entries);
    return tree;
  }
  static from<K extends Key,V>(entries:readonly [K,V][]):BTreeMap<K,V>{
    const tree=new BTreeMap<K,V>();
    // Constant tuple offsets keep the two independent types visible to AOT.
    for(const entry of entries)tree.set(entry[0],entry[1]);
    return tree;
  }
  static collect<K extends number,V>(entries:readonly [K,V][]):BTreeMap<K,V>{
    const values=new Map<K,V>(entries),tree=new BTreeMap<K,V>();
    const keys=[...values.keys()];
    keys.sort((a,b)=>a-b);
    // Re-establish the numeric key type at the native iterator boundary.
    // Otherwise AOT merges the tuple's vector values with the key flow.
    for(const key of keys)tree.storage.set(Number(key) as K,values.get(key)!);
    return tree;
  }
  entry<T>(this:BTreeMap<K,T[]>,key:K){return new VectorEntry(this,key);}
  clone<T extends string>(this:BTreeMap<K,T[]>):BTreeMap<K,T[]>{
    const copy=new BTreeMap<K,T[]>();
    for(const key of this.storage.keys()){
      const values=this.storage.get(key)!;
      copy.storage.set(key,values.slice());
    }
    return copy;
  }
  values_mut(){
    const map=this.storage;
    return {for_each(fn:(value:V)=>void){for(const value of map.values())fn(value);}};
  }
  // The supported enum tables have few variants. Keep the insertion order
  // sorted, so iteration can use the native iterators without allocations.
  private key(input:K){
    if(typeof input==="object")for(const k of this.storage.keys())if(compare(k,input)===0)return k;
    return input;
  }
  get size(){return this.storage.size;}
  len(){return this.storage.size;}
  contains_key(key:K){return this.has(key);}
  index(input:K):V{
    const key=this.key(input);
    if(!this.storage.has(key))throw RangeError("no entry found for key");
    return this.storage.get(key)!;
  }
  insert(key:K,v:V){
    const before=this.get(key);
    this.set(key,v);
    return before;
  }
  remove(input:K){
    const key=this.key(input),before=this.storage.get(key);
    this.storage.delete(key);
    return before;
  }
  extend(entries:readonly [K,V][]){
    for(const pair of entries)this.set(pair[0],pair[1]);
  }
  extend_iter(entries:{next():[K,V]|null}){
    for(let pair=entries.next();pair!==null;pair=entries.next())this.set(pair[0],pair[1]);
  }
  get(key:K){return this.storage.get(this.key(key));}
  has(key:K){return this.storage.has(this.key(key));}
  delete(key:K){return this.storage.delete(this.key(key));}
  clear(){this.storage.clear();}
  set(input:K,value:V){
    const key=this.key(input);
    if(this.storage.has(key)){this.storage.set(key,value);return this;}
    const after:K[]=[];
    for(const k of this.storage.keys())if(compare(k,key)>0)after.push(k);
    this.storage.set(key,value);
    for(const k of after){
      const old=this.storage.get(k)!;
      this.storage.delete(k);
      this.storage.set(k,old);
    }
    return this;
  }
  keys(){return this.storage.keys();}
  values(){return this.storage.values();}
  entries(){return this.storage.entries();}
  pairs(){
    const rows:[K,V][]=[];
    for(const [k,v] of this.storage)rows.push([k,v]);
    return rows;
  }
  // Read the two types separately. Native Map.entries() merges the key
  // and value flows in AOT, notably when values are borrowed vectors.
  [Symbol.iterator](){
    const storage=this.storage,keys=storage.keys();
    return {
      [Symbol.iterator](){return this;},
      next():IteratorResult<[K,V]>{
        const key=keys.next();
        if(key.done)return {done:true,value:undefined};
        return {done:false,value:[key.value,storage.get(key.value)!]};
      },
    };
  }
}

// Ordered Copy keys use the caller's derived Ord implementation, not JS
// object identity. Binary search also keeps iteration in Rust key order.
export class BTreeSet<T>{
  private readonly rows:T[]=[];
  private constructor(private readonly compare:(a:T,b:T)=>number){}
  static default<T>(compare:(a:T,b:T)=>number){return new BTreeSet(compare);}
  private lower(key:T){
    let lo=0,hi=this.rows.length;
    while(lo<hi){
      const mid=lo+Math.floor((hi-lo)/2);
      if(this.compare(this.rows[mid],key)<0)lo=mid+1;
      else hi=mid;
    }
    return lo;
  }
  insert(key:T){
    const i=this.lower(key);
    if(i<this.rows.length&&this.compare(this.rows[i],key)===0)return false;
    this.rows.splice(i,0,key);return true;
  }
  contains(key:T){
    const i=this.lower(key);
    return i<this.rows.length&&this.compare(this.rows[i],key)===0;
  }
  len(){return this.rows.length;}
  *iter(){for(const row of this.rows)yield row;}
  *[Symbol.iterator](){for(const row of this.rows)yield row;}
}
