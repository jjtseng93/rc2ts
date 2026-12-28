// A growable indexed vector of non-null records. Suffixes and iteration
// borrow their elements, including a mutation via last_mut_with_index.
import type {Key} from "./collection-indexed";
import {usize} from "./collection-map";

export class ObjectIndexVec<K extends number,T extends object>{
  private readonly rows:T[]=[];
  private constructor(private readonly key:Key<K>){}
  static new<K extends number,T extends object>(key:Key<K>){return new ObjectIndexVec<K,T>(key);}
  get raw(){return this;}
  last(this:this){return this.len()?this.rows[this.len()-1]:null;}
  last_mut(this:this){return this.last();}
  len(this:this){return this.rows.length;}
  is_empty(this:this){return !this.len();}
  index(this:this,index:K){
    const data=this.rows,i=index>>>0; if(i!==index||i>=data.length)throw RangeError("index out of bounds");
    return data[i];
  }
  next_index(this:this){return this.key.new(this.len());}
  last_index(this:this){
    const index=this.len()?this.key.new(this.len()-1):null;
    return new Last(index);
  }
  push(this:this,value:T){
    const index=this.next_index();
    this.rows.push(value);
    return index;
  }
  pop(this:this){
    const value=this.rows.pop();
    return {unwrap(){
      if(value===undefined)throw Error("called Option::unwrap() on a None value");
      return value;
    }};
  }
  iter(this:this){return new Borrow(this.rows,0);}
  suffix(this:this,first:number){
    if(usize(first)>this.len())throw RangeError("slice index out of bounds");
    const rows=this.rows;
    return {iter(){return new Borrow(rows,first);}};
  }
  iter_enumerated(this:this){
    const n=this.len(),rows=this.rows,key=this.key;
    key.new(n);
    return {find(predicate:(pair:{_0:K,_1:T})=>boolean){
      let found:{_0:K,_1:T}|null=null;
      for(let i=0;i<n;i++){
        const pair:{_0:K,_1:T}={_0:key.new(i),_1:rows[i]};
        if(predicate(pair)){found=pair;break;}
      }
      return new Found(found);
    }};
  }
}

class Found<K,T>{
  constructor(private readonly found:{_0:K,_1:T}|null){}
  map<U extends {}>(f:(pair:{_0:K,_1:T})=>U){return this.found===null?null:f(this.found);}
}
class Last<K>{
  constructor(private readonly index:K|null){}
  map<U extends {}>(f:(i:K)=>U){return this.index===null?null:f(this.index);}
}
class Borrow<T> implements IterableIterator<T>{
  constructor(private readonly rows:T[],private pos:number){}
  [Symbol.iterator](){return this;}
  next():IteratorResult<T>{
    return this.pos<this.rows.length?{done:false,value:this.rows[this.pos++]}:{done:true,value:undefined};
  }
  any(pred:(item:T)=>boolean){while(this.pos<this.rows.length)if(pred(this.rows[this.pos++]))return true;return false;}
  map<U>(f:(item:T)=>U){return new Mapped(this.rows,this.pos,f);}
}
class Mapped<T,U> implements IterableIterator<U>{
  constructor(private readonly rows:T[],private pos:number,private readonly f:(item:T)=>U){}
  [Symbol.iterator](){return this;}
  next():IteratorResult<U>{
    return this.pos>=this.rows.length?{done:true,value:undefined}:{done:false,value:this.f(this.rows[this.pos++])};
  }
}
