// Primitive ranges, formatting and iterator adapters for modular intervals.
import {ops} from "./host-ranges";
import {fmt as base, iter, Option, None} from "./compat";
export {u128,type i128,type bool,type Result,debug_assert,assert,write_pair,Option,None,Some} from "./compat";
export type RangeFull=ops.RangeFull;
export const RangeFull=ops.RangeFull;
export namespace fmt{
  export type Formatter=base.Formatter;
  export type Result=base.Result;
  export function from_fn(fmt:(out:Formatter)=>Result){return {fmt};}
}
// Mixed Ok/Err returns share a physical layout. Preserve the discriminated
// Result union at method boundaries and avoid speculative object property reads.
class Branch<K extends boolean,T,E>{
  constructor(readonly ok:K,readonly value:T,readonly error:E){}
}
export function success<T>(v:T){return new Branch(true,v,null);}
export function failure<E>(e:E){return new Branch(false,null,e);}
class Windows<T>{
  constructor(readonly values:readonly T[]){}
  filter_map<U extends {}>(f:(pair:[T,T])=>Option<U>){
    const out:U[]=[];
    for(let i=1;i<this.values.length;i++){
      const item=f([this.values[i-1],this.values[i]]);
      if(item!==None)out.push(item);
    }
    return out;
  }
}
export function array_windows<T>(values:readonly T[],width:2){
  if(width!==2)throw RangeError("expected adjacent pairs");
  return new Windows(values);
}
class MinChain<T extends {}>{
  constructor(readonly values:readonly T[]){}
  min_by_key(key:(v:T)=>bigint):Option<T>{
    if(!this.values.length)return None;
    let min=this.values[0],k=BigInt(key(min));
    for(let i=1;i<this.values.length;i++){
      const value=this.values[i],n=BigInt(key(value));
      if(n<k){min=value;k=n;}
    }
    return min;
  }
}
export const byKey={
  once:iter.once,
  chain<T extends {}>(first:readonly T[],tail:readonly T[]){return new MinChain(iter.chain(first,tail));},
};

// Bounded integer test data. The translator checks the exact signedness,
// shift bounds and materialized collection size before emitting a range.
