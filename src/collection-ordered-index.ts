// Tuple storage for dense typed indices. Rust collection keys provide
// their own Ord and PartialEq, including the locale-independent order.
export namespace OrderedIndex {
  export type At<I,V>={i:I,x:V};
  export type Hit<I,V>={i:I,v:V};
  export type Idx<I=never>=[I] extends [never]?number:{new:(n:number)=>I};
  interface Comparable {eq(other:this):boolean}
  export interface Ord extends Comparable {lt(other:this):boolean}
  export type Eq=Comparable;
  export type PartialEq<T=never>=[T] extends [never]?Comparable:{eq(self:T,other:T):boolean};
  export interface Hasher {write_length_prefix(n:number):void;write(bytes:Uint8Array):void}
  export interface Hash {hash<H extends Hasher>(state:H):void}
  export interface Index<I,T,U>{index(self:T,idx:I):U}
  export interface Option<T>{is_some():boolean;unwrap():T}
  class Presence {
    constructor(protected present:boolean){}
    is_some(){return this.present;}
    protected check(){if(!this.present)throw Error("unwrapped None");}
  }
  // The four iterator payload shapes are a pair, an indexed pair, an
  // indexed match and a value. Keep each in its own field so that a
  // mixed Native caller retains the concrete layout of nested records.
  // Presence is explicit: a value can itself be null or undefined.
  class Item<T> extends Presence {
    private constructor(present:boolean,private item?:T){super(present);}
    static some<T>(v:T){return new Item<T>(true,v);}
    static none<T>(){return new Item<T>(false);}
    unwrap(){this.check();return this.item as T;}
  }
  class Numbered<T> extends Presence {
    private constructor(present:boolean,private numbered?:T){super(present);}
    static some<T>(v:T){return new Numbered<T>(true,v);}
    static none<T>(){return new Numbered<T>(false);}
    unwrap(){this.check();return this.numbered as T;}
  }
  class Selection<T> extends Presence {
    private constructor(present:boolean,private selection?:T){super(present);}
    static some<T>(v:T){return new Selection<T>(true,v);}
    static none<T>(){return new Selection<T>(false);}
    unwrap(){this.check();return this.selection as T;}
  }
  class PickValue<T> extends Presence {
    private constructor(present:boolean,private pickvalue?:T){super(present);}
    static some<T>(v:T){return new PickValue<T>(true,v);}
    static none<T>(){return new PickValue<T>(false);}
    unwrap(){this.check();return this.pickvalue as T;}
  }
  export function then_some<T>(test:boolean,value:T){return test?Selection.some(value):Selection.none<T>();}
  export interface Iterator<T>{
    next():Option<T>;
    map<U>(f:(x:T)=>U):Iterator<U>;
  }
  export interface DoubleEndedIterator<T> extends Iterator<T>{
    next_back():Option<T>;
    map<U>(f:(x:T)=>U):DoubleEndedIterator<U>;
  }
  class Double<T> implements DoubleEndedIterator<T>{
    private start=0;
    private end:number;
    constructor(private rows:readonly T[]){this.end=rows.length;}
    next(){return this.start===this.end?Item.none<T>():Item.some(this.rows.at(this.start++)!);}
    next_back(){return this.start===this.end?Item.none<T>():Item.some(this.rows.at(--this.end)!);}
    map<U>(f:(x:T)=>U):DoubleEndedIterator<U>{return new Mapped(this,f);}
  }
  class Enumerated<I extends number,T> implements DoubleEndedIterator<At<I,T>>{
    private start=0;
    private end:number;
    constructor(private rows:readonly T[],private key:(i:number)=>I){this.end=rows.length;}
    private at(i:number){return Numbered.some<At<I,T>>({i:this.key(i),x:this.rows.at(i)!});}
    next(){return this.start===this.end?Numbered.none<At<I,T>>():this.at(this.start++);}
    next_back(){return this.start===this.end?Numbered.none<At<I,T>>():this.at(--this.end);}
    map<U>(f:(x:At<I,T>)=>U):DoubleEndedIterator<U>{return new MappedIndex(this,f);}
  }
  class Mapped<T,U> implements DoubleEndedIterator<U>{
    constructor(private rows:DoubleEndedIterator<T>,private f:(x:T)=>U){}
    private apply(row:Option<T>){return row.is_some()?Item.some(this.f(row.unwrap())):Item.none<U>();}
    next(){return this.apply(this.rows.next());}
    next_back(){return this.apply(this.rows.next_back());}
    map<V>(f:(x:U)=>V):DoubleEndedIterator<V>{return new Mapped(this,f);}
  }
  // Enumerated map closures receive an extra tuple layer. They have
  // a different ABI from the direct value maps above.
  class MappedIndex<T,U> implements DoubleEndedIterator<U>{
    constructor(private rows:DoubleEndedIterator<T>,private f:(x:T)=>U){}
    private apply(row:Option<T>){return row.is_some()?Numbered.some(this.f(row.unwrap())):Numbered.none<U>();}
    next(){return this.apply(this.rows.next());}
    next_back(){return this.apply(this.rows.next_back());}
    map<V>(f:(x:U)=>V):DoubleEndedIterator<V>{return new Mapped(this,f);}
  }
  class Forward<T> implements Iterator<T>{
    constructor(private scan:()=>Option<T>){}
    next(){return this.scan();}
    map<U>(f:(x:T)=>U):Iterator<U>{return new FilterMap(this,f);}
  }
  class FilterMap<T,U> implements Iterator<U>{
    constructor(private source:Iterator<T>,private read:(t:T)=>U){}
    next(){
      const item=this.source.next();
      return item.is_some()?PickValue.some(this.read(item.unwrap())):PickValue.none<U>();
    }
    map<V>(f:(x:U)=>V):Iterator<V>{return new FilterMap(this,f);}
  }
  export class Vec<I extends number>{
    constructor(private values:I[]){}
    static new<I extends number>(){return new Vec<I>([]);}
    sort_by_key<K extends Ord>(key:(i:I)=>K){
      this.values.sort((i,j)=>{
        const a=key(i),b=key(j);
        return a.lt(b)?-1:b.lt(a)?1:0;
      });
    }
    partition_point(test:(i:I)=>boolean){
      let lo=0,hi=this.values.length;
      while(lo<hi){
        const mid=lo+Math.floor((hi-lo)/2);
        if(test(this.values[mid]))lo=mid+1;
        else hi=mid;
      }
      return lo;
    }
    slice(start:number){
      if(!Number.isInteger(start)||start<0||start>this.values.length)throw RangeError("invalid slice");
      const values=this.values;
      return {iter(){
        let pos=start;
        return {map_while<U>(read:(i:I)=>Option<U>){
          return new Forward<U>(()=>pos===values.length?Selection.none<U>():read(values[pos++]));
        }};
      }};
    }
  }
  export type Pair<K=unknown,V=unknown>={readonly k:K,readonly v:V};
  export class IndexVec<I extends number,T extends Pair>{
    private constructor(readonly raw:readonly T[],private readonly key:Idx<I>|null){}
    static new<I extends number,T extends Pair>(){return new IndexVec<I,T>([],null);}
    static from_iter<I extends number,T extends Pair>(iter:Iterable<T>,key:Idx<I>){
      const rows:T[]=[];
      for(const value of iter)rows.push(value);
      return new IndexVec<I,T>(rows,key);
    }
    len(){return this.raw.length;}
    is_empty(){return this.raw.length===0;}
    get(i:I):Option<T>{
      if(!Number.isSafeInteger(i)||i<0)throw RangeError("invalid index");
      return i<this.raw.length?Item.some(this.raw.at(i)!):Item.none<T>();
    }
    at(i:I){if(!Number.isSafeInteger(i)||i<0||i>=this.raw.length)throw RangeError("index out of bounds");return this.raw.at(i)!;}
    iter(){return new Double<T>(this.raw);}
    into_iter(){return this.iter();}
    private index(n:number){
      if(this.key===null||typeof this.key==="number")throw RangeError("empty index domain");
      const key=this.key.new(n);
      if(key!==n)throw RangeError("Idx must preserve its numeric value");
      return key;
    }
    iter_enumerated(){
      if(this.key!==null)this.index(this.len());
      return new Enumerated(this.raw,i=>this.index(i));
    }
    into_iter_enumerated(){return this.iter_enumerated();}
    indices(){
      if(this.key!==null)this.index(this.len());
      const rows:I[]=[];
      for(let n=0;n<this.len();n++)rows.push(this.index(n));
      return {collect(){return new Vec(rows);}};
    }
    eq(this:IndexVec<I,Pair<Eq,Eq>>,other:IndexVec<I,Pair<Eq,Eq>>){
      if(this.raw.length!==other.raw.length)return false;
      for(let i=0;i<this.raw.length;i++){
        const {k,v}=this.raw[i],{k:l,v:w}=other.raw[i];
        if(!k.eq(l)||!v.eq(w))return false;
      }
      return true;
    }
    hash<H extends Hasher>(this:IndexVec<I,Pair<Hash,Hash>>,state:H){
      state.write_length_prefix(this.raw.length);
      for(const {k:key,v:value} of this.raw){
        key.hash(state);value.hash(state);
      }
    }
  }
}
