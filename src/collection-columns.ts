// Shared borrowed vectors. Mapped views can be cloned at the current
// position. The eager adapters only feed immediate collection and zip.
export class BorrowVec<T>{
  constructor(private readonly values:T[]=[]){}
  static new<T>():BorrowVec<T>{return new BorrowVec<T>();}
  static with_capacity<T>(_n:number){return new BorrowVec<T>();}
  len(){return this.values.length;}
  first(){return this.values[0];}
  at(index:number):T{return this.values[index];}
  push(value:T){this.values.push(value);}
  iter(){return this.values;}
  into_iter(){return new Owned(this.values);}
  extend(source:readonly T[]){for(const item of source)this.values.push(item);}
}
export function singleVec<T>(value:T){return new BorrowVec([value]);}
export class FieldList<T>{
  constructor(private readonly items:readonly T[]){}
  map<R>(f:(item:T)=>R){return new CollectFields(this.items,f);}
  flat_map<R>(f:(item:T)=>BorrowVec<R>){return new FlattenFields(this.items,f);}
}
class CollectFields<T,R>{
  constructor(private items:readonly T[],private f:(item:T)=>R){}
  collect(){
    const out=new BorrowVec<R>();
    for(const item of this.items)out.push(this.f(item));
    return out;
  }
}
class FlattenFields<T,R>{
  constructor(private items:readonly T[],private f:(item:T)=>BorrowVec<R>){}
  collect(){
    const out=new BorrowVec<R>();
    for(const item of this.items)out.extend(this.f(item).iter());
    return out;
  }
}
class View<T>{
  constructor(private readonly items:readonly T[]){}
  copied(){return this.items;}
  map<R>(f:(item:T)=>R){return new Mapped(this.items,f);}
  filter(test:(item:T)=>boolean){return new Filtered(this.items,test);}
}
class Filtered<T>{
  constructor(private items:readonly T[],private test:(item:T)=>boolean){}
  forEach(f:(item:T)=>void){for(const item of this.items)if(this.test(item))f(item);}
}
class Mapped<T,R>{
  private index=0;
  constructor(private items:readonly T[],private f:(item:T)=>R){}
  clone(){const copy=new Mapped(this.items,this.f);copy.index=this.index;return copy;}
  [Symbol.iterator](){return this;}
  next():IteratorResult<R,undefined>{
    if(this.index<this.items.length)return {done:false,value:this.f(this.items[this.index++])};
    return {done:true,value:undefined};
  }
}
class Owned<T>{
  constructor(private items:readonly T[]){}
  filter_map<R extends {}>(f:(item:T)=>R|null){
    const result:R[]=[];
    for(const item of this.items){const value=f(item);if(value!==null)result.push(value);}
    return result;
  }
  zip<R>(other:readonly R[]){
    const pairs:[T,R][]=[];
    for(let i=0;i<this.items.length&&i<other.length;i++){
      pairs.push([this.items[i],other[i]]);
    }
    return pairs;
  }
}
export function indexRange(start:number,end:number){
  return {
    map<T>(f:(i:number)=>T){
      return {collect(){
        const out=new BorrowVec<T>();
        for(let i=start;i<end;i++)out.push(f(i));
        return out;
      }};
    }
  };
}

export class PatternList<T> {
  private readonly pats:T[]=[];
  static new<T>():PatternList<T>{return new PatternList<T>();}
  static with_capacity<T>(_n:number){return new PatternList<T>();}
  push(item:T){this.pats.push(item);}
  extend(items:readonly T[]){for(const item of items)this.pats.push(item);}
  first(){return this.pats[0];}
  iter(){return new View(this.pats);}
}
