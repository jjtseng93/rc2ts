// Storage for two parallel SmallVecs. Do not materialize a filtered
// iterator: every test and map runs exactly once, in pull order.
export type Pu128=bigint;
export function Pu128(value:bigint){
  if(BigInt(value)<0n||BigInt(value)>0xffff_ffff_ffff_ffff_ffff_ffff_ffff_ffffn)throw RangeError("u128");
  return BigInt(value);
}
class ScalarOption<T>{
  constructor(private slot:T|null){}
  unwrap(){if(this.slot===null)throw Error("None");return this.slot;}
  unwrap_or_else(f:()=>T){return this.slot===null?f():this.slot;}
}
export class Option<T>{
  constructor(readonly value:T|null){}
  unwrap(){
    if(this.value===null)throw Error("Option::unwrap on None");
    return this.value;
  }
  unwrap_or_else(f:()=>T){return this.value===null?f():this.value;}

}
export interface Slice<T>{
  len():number;
  at(index:number):T;
  last():ScalarOption<T>;
}
export class SmallVec<T> implements Slice<T> {
  private items:T[]=[];
  clone(){const other=new SmallVec<T>();other.items=this.items.slice();return other;}
  len(){return this.items.length;}
  at(i:number):T{
    if(!(i>=0&&i<this.items.length&&i===(i>>>0)))throw RangeError("index");
    return this.items.at(i)!;
  }
  last(){return new ScalarOption<T>(this.items.length===0?null:this.items[(this.items.length-1)>>>0]);}
  set(i:number,item:T){this.at(i);this.items.splice(i,1,item);}
  push(item:T){this.items.push(item);}
  join(separator:string){return this.items.join(separator);}
  insert(i:number,item:T){
    if((i>>>0)!==i||i>this.items.length)throw RangeError("insert index");
    this.items.splice(i,0,item);
  }
  contains(item:T){
    return this.items.includes(item);
  }
}
export function smallvec<T>(...values:T[]){
  const result=new SmallVec<T>();
  for(const v of values)result.push(v);
  return result;
}
class Mapped<T,A,B>{
  constructor(private source:Iterator<T>,private f:(v:T)=>[A,B]){}
  unzip():[SmallVec<A>,SmallVec<B>]{
    const a=new SmallVec<A>(),b=new SmallVec<B>();
    const source=this.source;
    for(let v=source.next().value;v!==null;v=source.next().value){
      const [x,y]=this.f(v);
      a.push(x);
      b.push(y);
    }
    return [a,b];
  }
}
export abstract class Iterator<T>{
  abstract next():Option<T>;
  map<A,B>(f:(value:T)=>[A,B]){return new Mapped(this,f);}
  filter(f:(value:T)=>boolean):Iterator<T>{return new Filter(this,f);}
  find_map<A>(f:(value:T)=>A|null){
    for(let v=this.next().value;v!==null;v=this.next().value){
      const x=f(v);
      if(x!==null)return new ScalarOption(x);
    }
    return new ScalarOption<A>(null);
  }
}
class Filter<T> extends Iterator<T>{
  constructor(private source:Iterator<T>,private f:(v:T)=>boolean){super();}
  next():Option<T>{
    for(;;){
      const item=this.source.next();
      if(item.value===null||this.f(item.value))return item;
    }
  }
}
export namespace iter {
  export class Zip<A,B> extends Iterator<{v:A,t:B}>{
    private index=0;
    constructor(private a:Slice<A>,private b:Slice<B>){super();}
    next():Option<{v:A,t:B}>{
      const i=this.index;
      if(i>=this.a.len()||i>=this.b.len())return new Option<{v:A,t:B}>(null);
      this.index=i+1;
      return new Option<{v:A,t:B}>({v:this.a.at(i),t:this.b.at(i)});
    }
    get length(){return Math.min(this.a.len(),this.b.len())-this.index;}
    *[Symbol.iterator](){for(let p=this.next().value;p!==null;p=this.next().value)yield {val:p.v,bb:p.t};}
    size_hint():[number,ScalarOption<number>]{
      const remaining=Math.min(Number(this.a.len()),Number(this.b.len()))-this.index;
      return [remaining,new ScalarOption(remaining)];
    }
  }
  export function zip<A,B>(a:Slice<A>,b:Slice<B>){return new Zip(a,b);}
}
export function bug(message:string,value:Pu128):never{
  throw Error(message.replace("{:?}",String(value)));
}
