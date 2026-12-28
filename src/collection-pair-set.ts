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
