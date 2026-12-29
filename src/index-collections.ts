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
