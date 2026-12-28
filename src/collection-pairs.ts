// Operations supplied by a Copy + Ord element with closed Add and Sub.
// A value's ordering and arithmetic belong to its concrete type. In
// particular a checked u64 cannot be reduced to JavaScript number.
export interface Metric<T>{
  eq(other:T):boolean;
  lt(other:T):boolean;
  gt(other:T):boolean;
  ge(other:T):boolean;
  le(other:T):boolean;
  add(other:T):T;
  sub(other:T):T;
  min(other:T):T;
  max(other:T):T;
}

function position(i:number,end:number){
  if(!Number.isSafeInteger(i)||i<0||i>end)throw RangeError("invalid pair index");
  return i;
}

// The iterator borrows the vector. No slice is allocated for a suffix
// and breaking a let-chain never reads the following pair.
class Scan<T>{
  private readonly end:number;
  constructor(private readonly values:T[],private index:number){
    this.end=values.length;
    position(index,Number.MAX_SAFE_INTEGER);
  }
  [Symbol.iterator](){return this;}
  next():IteratorResult<T,undefined>{
    if(this.index>=this.end)return {done:true,value:undefined};
    return {done:false,value:this.values.at(this.index++)!};
  }
}

// Match core::slice::partition_point's probe order, including its final
// comparison. Checked arithmetic in a predicate can panic.
export function partition_point<T>(values:readonly T[],test:(x:T)=>boolean){
  let size=values.length,base=0;
  if(!size)return 0;
  while(size>1){
    const half=Math.floor(size/2),mid=base+half;
    if(test(values.at(mid)!))base=mid;
    size-=half;
  }
  return base+Number(test(values.at(base)!));
}

export class Pairs<T extends [object,object]>{
  private readonly values:T[]=[];
  static new<T extends [object,object]>(){return new Pairs<T>();}
  len(){return this.values.length;}
  // Only used for destructuring Some(&(a,b)) with object-valued slots.
  get(i:number):T|[null,null]{
    return this.values.at(position(i,Number.MAX_SAFE_INTEGER))??[null,null];
  }
  push(x:T){this.values.push(x);}
  set(i:number,x:T){this.values.splice(position(i,this.len()-1),1,x);}
  insert(i:number,x:T){this.values.splice(position(i,this.len()),0,x);}
  // Only for immediate drop(drain(...)) of Copy values.
  drain(start:number,end:number){
    position(start,position(end,this.len()));
    this.values.splice(start,end-start);
  }
  iter(start=0){return new Scan(this.values,start);}
  partition_point(test:(x:T)=>boolean){return partition_point(this.values,test);}
}

// Keep the checked integer operation on the return value of partition_point.
// In particular, a line at index zero is Some(0), an empty table gives None.
class PartitionIndex {
  constructor(private readonly value:number){}
  checked_sub(n:number){
    if(!Number.isSafeInteger(n)||n<0)throw RangeError("invalid usize");
    return this.value<n?null:this.value-n;
  }
}
export function checked_partition_point<T>(values:readonly T[],test:(x:T)=>boolean){
  return new PartitionIndex(partition_point(values,test));
}
