// Borrow a slice while consuming a filter_map → map chain. No spread,
// argument-count limit or intermediate array, even for large blocks.
export class ScanRows<T> {
  readonly #rows:T[]=[];
  push(row:T){this.#rows.push(row);}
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
