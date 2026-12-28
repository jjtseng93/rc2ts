// A borrowed map over an IndexVec is consumed by collect. Passing its
// constructor preserves the key and element types without a cast.
import {bounds} from "./collection-rows";

class Project<T,U>{
  private consumed=false;
  constructor(private items:readonly T[],private fn:(t:T)=>U){}
  collect<C>(out:new(items:U[])=>C){
    if(this.consumed)throw ReferenceError("iterator already consumed");
    this.consumed=true;
    return new out(Array.from(this.items,this.fn));
  }
}
class Borrow<T>{
  constructor(private items:readonly T[]){}
  map<U>(fn:(item:T)=>U){return new Project(this.items,fn);}
  [Symbol.iterator](){return this.items.values();}
}
export class CollectedIndexVec<I extends number,T>{
  constructor(readonly raw:T[]){}
  iter(){return new Borrow(this.raw);}
  set(key:I,value:T){
    const raw=this.raw,i=key>>>0;
    if(i!==key||i>=raw.length)bounds();
    raw.fill(value,i,i+1);
  }
}
