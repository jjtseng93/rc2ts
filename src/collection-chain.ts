// Preserve Rust filter/chain evaluation: a failed predicate or an early
// return from the loop cannot touch any later entry, including the tail.
type Copy=number|string|boolean|bigint;
class Once<T>{
  private consumed=false;
  constructor(private readonly value:T){}
  [Symbol.iterator](){return this;}
  next():IteratorResult<T,undefined>{
    if(this.consumed)return {done:true,value:undefined};
    this.consumed=true;
    return {done:false,value:this.value};
  }
}
export const iter={once<T>(item:T){return new Once(item);}};
class Chain<T extends Copy>{
  private index=0;
  private readonly end:number;
  constructor(private readonly values:readonly T[],private readonly test:((value:T)=>boolean)|null,private readonly last:Once<T>){
    this.end=values.length;
  }
  [Symbol.iterator](){return this;}
  next():IteratorResult<T,undefined>{
    while(this.index<this.end){
      const value=this.values.at(this.index++)!;
      if(!this.test||this.test(value))return {done:false,value};
    }
    return this.last.next();
  }
}
class Filter<T extends Copy>{
  constructor(private readonly values:readonly T[],private readonly test:(value:T)=>boolean){}
  chain(last:Once<T>){return new Chain(this.values,this.test,last);}
}
class Copied<T extends Copy>{
  constructor(private readonly values:readonly T[]){}
  chain(last:Once<T>){return new Chain(this.values,null,last);}
  filter(test:(value:T)=>boolean){return new Filter(this.values,test);}
}
class Items<T extends Copy>{
  constructor(private readonly values:readonly T[]){}
  copied(){return new Copied(this.values);}
}
export class CopySlice<T extends Copy>{
  constructor(private readonly values:readonly T[]){}
  iter(){return new Items(this.values);}
}

// Use the real HIR constant. The context provides the same method view
// for the local root as for the IDs from ModuleItems::owners().
export {CRATE_OWNER_ID,type OwnerId as RawOwnerId,type HirId} from "../output/rustc_hir_id/src/lib.partial";

class Tail<T>{
  private active=true;
  constructor(private readonly input:Iterator<T>,private readonly tail:Once<T>){}
  [Symbol.iterator](){return this;}
  next():IteratorResult<T,undefined>{
    if(this.active){
      const item=this.input.next();
      if(!item.done)return item;
      this.active=false;
    }
    return this.tail.next();
  }
}
export class Chainable<T>{
  constructor(private readonly input:Iterator<T>){}
  chain(tail:Once<T>){return new Tail(this.input,tail);}
}
