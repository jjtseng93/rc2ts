// The Rust key is a value containing one integer index. Two distinct JS
// objects with the same index compare equal, even after a Copy operation.
function checkedIndex(n:number){
  if(!Number.isSafeInteger(n)||n<0)throw RangeError("invalid index");
  return n;
}
export class IndexSet<K> {
  private readonly indices = new Set<number>();
  constructor(private readonly member:(key:K)=>number) {}
  static collect<K>(values:readonly K[],member:(key:K)=>number){
    const result=new IndexSet(member);
    result.extend(values);
    return result;
  }
  extend(values:readonly K[]){for(const value of values)this.insert(value);}
  insert(key:K){
    const size=this.indices.size;
    this.indices.add(checkedIndex(this.member(key)));
    return size!==this.indices.size;
  }
  contains(key:K){return this.indices.has(checkedIndex(this.member(key)));}
}

class Copies<T extends object> {
  private cursor=0;
  constructor(private readonly items:readonly T[],readonly copy:(value:T)=>T){}

  next():T|null{
    if(this.cursor>=this.items.length)return null;
    return this.copy(this.items[this.cursor++]);
  }
}
class Flat<T extends object> {
  constructor(readonly items:readonly T[],readonly copy:(value:T)=>T) {}
  copied(){return new Copies(this.items,this.copy);}
}
class Entries<T extends object> {
  constructor(readonly items:readonly T[]|undefined,readonly copy:(value:T)=>T) {}
  flatten(){return new Flat(this.items??[],this.copy);}
}
class Bucket<T extends object>{
  constructor(readonly items:readonly T[]|undefined,readonly copy:(value:T)=>T) {}
  into_iter(){return new Entries(this.items,this.copy);}
}
export class IndexListMap<K extends object> {
  private readonly entries=new Map<number,readonly K[]>();
  constructor(private readonly member:(key:K)=>number,private readonly copy:(value:K)=>K){}
  insert(key:K,values:readonly K[]){
    const i=checkedIndex(this.member(key)),old=this.entries.get(i);
    this.entries.set(i,values);
    return old;
  }
  get(key:K){return new Bucket(this.entries.get(checkedIndex(this.member(key))),this.copy);}
}
class Lookup<T> {
  constructor(readonly value:T|undefined) {}
  unwrap(){
    if(this.value===undefined)throw Error("called `Option::unwrap()` on a `None` value");
    return this.value;
  }
}
export class IndexMap<K,V> {
  private readonly entries=new Map<number,V>();
  constructor(private readonly member:(key:K)=>number) {}
  insert(key:K,value:V){
    const i=checkedIndex(this.member(key)),old=this.entries.get(i);
    this.entries.set(i,value);
    return old;
  }
  get(key:K){return new Lookup(this.entries.get(checkedIndex(this.member(key))));}
}

// Preserve insertion order even when consecutive keys are from different
// crates. The two indices of DefId need not fit in one safe JS integer.
export class DefIndexSet<K extends {krate:number;index:number}>{
  private readonly byCrate=new Map<number,Set<number>>();
  private readonly values:K[]=[];
  static default<T extends {krate:number;index:number}>(){return new DefIndexSet<T>()}
  insert(key:K){
    const krate=checkedIndex(key.krate),index=checkedIndex(key.index);
    let items=this.byCrate.get(krate);
    if(!items)this.byCrate.set(krate,items=new Set());
    if(items.has(index))return false;
    items.add(index);
    this.values.push(key);
    return true;
  }
  iter():readonly K[]{return this.values}
}

// HIR identity is the pair (owner, item-local id), never JS object
// identity. Maps of maps avoid precision loss from packing into a number.
interface HirKey{
  readonly owner:{readonly def_id:{readonly local_def_index:number}};
  readonly local_id:{index():number};
}
export class HirIdSet<K extends HirKey>{
  private readonly owners=new Map<number,Set<number>>();
  insert(id:K){
    const owner=checkedIndex(id.owner.def_id.local_def_index),local=checkedIndex(id.local_id.index());
    let keys=this.owners.get(owner);
    if(!keys)this.owners.set(owner,keys=new Set());
    if(keys.has(local))return false;
    keys.add(local);
    return true;
  }
  contains(id:K){
    const owner=checkedIndex(id.owner.def_id.local_def_index),local=checkedIndex(id.local_id.index());
    return this.owners.get(owner)?.has(local)??false;
  }
}

export class HirIdMap<K extends HirKey,V>{
  private readonly owners=new Map<number,Map<number,V>>();
  private readonly entries:HirPair<K,V>[]=[];
  static default<K extends HirKey,V>(){return new HirIdMap<K,V>()}
  is_empty(){return this.entries.length===0}
  get(id:K){
    const owner=checkedIndex(id.owner.def_id.local_def_index),local=checkedIndex(id.local_id.index());
    return this.owners.get(owner)?.get(local);
  }
  entry(id:K){
    const owner=checkedIndex(id.owner.def_id.local_def_index),local=checkedIndex(id.local_id.index());
    let byId=this.owners.get(owner);
    if(!byId)this.owners.set(owner,byId=new Map());
    return new HirEntry(byId,local,id,this.entries);
  }
  iter():readonly HirPair<K,V>[]{return this.entries}
  [Symbol.iterator](){return this.iter().values()}
}
class HirEntry<K,V>{
  constructor(private readonly byId:Map<number,V>,private readonly index:number,private readonly id:K,private readonly entries:HirPair<K,V>[]){}
  or_insert(value:V){
    if(this.byId.has(this.index))return this.byId.get(this.index)!;
    this.byId.set(this.index,value);
    this.entries.push(new HirPair(this.id,value));
    return value;
  }
}

// Keep the key and value types distinct when iterating captured uses.
class HirPair<K,V>{
  constructor(readonly key:K,readonly value:V){}
}
