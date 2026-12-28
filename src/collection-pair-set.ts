// A pair of integer IDs is a structural key, never an array identity.
export class PairSet{
  private readonly rows=new Map<number,Set<number>>();
  static collect(pairs:readonly (readonly [number,number])[]){
    const result=new PairSet();
    for(const [a,b] of pairs){
      let row=result.rows.get(a);
      if(!row)result.rows.set(a,row=new Set());
      row.add(b);
    }
    return result;
  }
  contains([a,b]:readonly [number,number]){return this.rows.get(a)?.has(b)??false;}
}

// A vector of pairs with an immutable Copy key and a separately cloned
// value. Clone each value at insertion time, in the slice's original order.
class Entry<K,V>{ constructor(readonly key:K,readonly value:V){} }
export class ClonePairs<T extends readonly [unknown,{clone():T[1]}]>{
  private readonly values:Entry<T[0],T[1]>[]=[];
  static new<T extends readonly [unknown,{clone():T[1]}]>(){return new ClonePairs<T>();}
  push(entry:T){this.values.push(new Entry(entry[0],entry[1]));}
  iter():readonly Entry<T[0],T[1]>[]{return this.values;}
  extend_from_slice(other:ClonePairs<T>){
    if(other===this)throw TypeError("aliased vector");
    for(const {key,value} of other.values)this.values.push(new Entry(key,value.clone()));
  }
}
export function slice_index<T>(values:readonly T[],i:number){
  if(!Number.isSafeInteger(i)||i<0||i>=values.length)throw RangeError("index out of bounds");
  return values.at(i)!;
}

// Numeric coordinate keys use both fields, independent of JS identity.
export class Coordinates{
  private readonly rows=new Map<number,Set<number>>();
  add(x:number,y:number){
    let row=this.rows.get(x);
    if(!row)this.rows.set(x,row=new Set());
    const old=row.size;
    return row.add(y).size!==old;
  }
}

class Link<T>{
  next:Link<T>|null=null;
  constructor(readonly value:T){}
}

export class VecDeque<T extends {}>{
  private head:Link<T>|null=null;
  private tail:Link<T>|null=null;
  push_back(x:T){
    const row=new Link(x);
    if(this.tail)this.tail.next=row;
    else this.head=row;
    this.tail=row;
  }
  pop_front(){
    const row=this.head;
    if(!row)return null;
    this.head=row.next;
    if(!this.head)this.tail=null;
    return row.value;
  }
  extend(iterable:{next():T|null}){for(let x=iterable.next();x!==null;x=iterable.next())this.push_back(x);}
}

export class IndexFilter<T extends number>{
  constructor(private source:{next():T|null}){}
  filter(test:(item:T)=>boolean){
    const {source}=this;
    return {map<U extends {}>(f:(v:T)=>U){
      return {next():U|null{
        for(let v=source.next();v!==null;v=source.next())if(test(v))return f(v);
        return null;
      }};
    }};
  }
}
