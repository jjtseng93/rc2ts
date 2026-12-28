// Borrow a slice while consuming a filter_map → map chain. No spread,
// argument-count limit or intermediate array, even for large blocks.
export class ScanRows<T> {
  readonly #rows:T[]=[];
  push(row:T){this.#rows.push(row);}
  as_slice():readonly T[]{return this.#rows;}
  iter(){return new Scan(this.#rows);}
}
class Scan<T>{
  constructor(private readonly rows:readonly T[]){}
  filter_map<U extends {}>(filter:(item:T)=>U|null){
    return new Filtered(this.rows,filter);
  }
}
class Filtered<T,U extends {}>{
  constructor(private readonly rows:readonly T[],private readonly filter:(item:T)=>U|null){}
  collect():U[]{
    const result:U[]=[];
    for(const row of this.rows){
      const item=this.filter(row);
      if(item!==null)result.push(item);
    }
    return result;
  }
  map<V>(map:(value:U)=>V){return new Mapped(this.rows,this.filter,map);}
}
class Mapped<T,U extends {},V>{
  private next=0;
  constructor(private readonly rows:readonly T[],private readonly filter:(item:T)=>U|null,
              private readonly map:(value:U)=>V){}
  append(output:V[]){
    while(this.next<this.rows.length){
      const value=this.filter(this.rows[this.next++]);
      if(value!==null)output.push(this.map(value));
    }
  }
}
export class AppendVec<V>{
  readonly #items:V[]=[];
  len(){return this.#items.length;}
  extend(iter:{append(output:V[]):void}){iter.append(this.#items);}
  index(i:number){
    if(!Number.isSafeInteger(i)||i<0||i>=this.#items.length)throw RangeError("index out of bounds");
    return this.#items.at(i)!;
  }
  iter():readonly V[]{return this.#items;}
}

// FxHashSet over Rust keys whose Eq is derived from owner and local
// indices. Independent JS objects can represent the same Rust key.
export type ScopedKey={owner:{def_id:{local_def_index:number}},local_id:{index():number}};
export class ScopedSet {
  readonly #owners=new Map<number,Set<number>>();
  insert(key:ScopedKey){
    const owner=key.owner.def_id.local_def_index,local=key.local_id.index();
    let set=this.#owners.get(owner);
    if(!set)this.#owners.set(owner,set=new Set<number>());
    const size=set.size;
    set.add(local);
    return set.size!==size;
  }
  contains(key:ScopedKey){return this.#owners.get(key.owner.def_id.local_def_index)?.has(key.local_id.index())??false;}
}

// Rust Eq and Hash use the owner and local index, not object identity.
// Retain the first inserted key even if the next occurrence has the same
// value in a fresh JS object. Enumerate in global insertion order.
function scopedId(key:ScopedKey){
  const owner=key.owner.def_id.local_def_index,local=key.local_id.index();
  if(!Number.isInteger(owner)||owner<0||owner>0xffffffff||!Number.isInteger(local)||local<0||local>0xffffffff)
    throw RangeError("invalid scoped index");
  return BigInt(owner)<<32n|BigInt(local);
}
export function scopedEq(a:ScopedKey,b:ScopedKey){return scopedId(a)===scopedId(b);}
export class ScopedMap<K extends ScopedKey,V extends object>{
  private readonly rows:{key:K,value:V}[]=[];
  private readonly table=new Map<bigint,V>();
  private constructor(private readonly ctor:new()=>V){}
  static default<K extends ScopedKey,V extends object>(ctor:new()=>V){return new ScopedMap<K,V>(ctor);}
  entry(key:K){
    const id=scopedId(key),table=this.table,rows=this.rows,ctor=this.ctor;
    return {or_default(){
      const old=table.get(id);
      if(old!==undefined)return old;
      const value=new ctor();
      rows.push({key,value});table.set(id,value);
      return value;
    }};
  }
  into_iter(){
    const rows=this.rows;
    let ix=0;
    return {filter_map<T extends object>(choose:(key:K,value:V)=>T|null){
      return {collect(){
        const result:T[]=[];
        while(ix<rows.length){
          const row=rows[ix++],value=choose(row.key,row.value);
          if(value!==null)result.push(value);
        }
        return result;
      }};
    }};
  }
}
export class PeekRows<T>{
  private pos=0;
  constructor(private readonly rows:readonly T[]){}
  peekable(){return this;}
  peek(){return this.pos<this.rows.length?this.rows[this.pos]:null;}
  next(){return this.pos<this.rows.length?this.rows[this.pos++]:null;}
}
export const swapPair={swap<T>(a:T,b:T):[T,T]{return [b,a];}};
