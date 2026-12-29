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

// Collect a short, exact-size borrowed field iterator. Only pure filters
// are admitted before the map so all constructor queries retain their order.
export class Types<T>{
  constructor(private readonly values:T[]){}
  filter(f:(a:T)=>boolean){
    const out:T[]=[];
    for(const v of this.values)if(f(v))out.push(v);
    return new Types(out);
  }
  map<R>(f:(a:T)=>R){
    const out:R[]=[];
    for(const v of this.values)out.push(f(v));
    return new Collected(out);
  }
}
class Collected<T>{
  constructor(private values:T[]){}
  collect(){return this.values;}
}
export function map<T,R>(v:T[],f:(a:T)=>R){
  const out:R[]=[];
  for(let i=0;i<v.length;i++){
    const item=v.at(i);
    if(item===undefined)throw RangeError("uninitialized field");
    out.push(f(item));
  }
  return out;
}

// A copied unit constructor has no payload. Data-carrying constructors
// come from the pattern context and retain its own Clone implementation.
export class Terminal<K>{
  constructor(readonly tag:K){}
  clone(){return this;}
}
export function matches<K>(value:{tag:K},other:Terminal<K>){return value.tag===other.tag;}
export function clone<T extends {clone():T}>(ctor:T):T{
  if(ctor instanceof Terminal)return ctor.clone();
  return ctor.clone();
}
class Success<T>{readonly ok=true;constructor(readonly value:T){}}
export function Ok<T>(value:T){return new Success(value);}
export function replace<T>(fields:T[],index:number,value:T){
  if(index<0||index>=fields.length||!Number.isInteger(index))throw RangeError("field index");
  fields.splice(index,1,value);
}
