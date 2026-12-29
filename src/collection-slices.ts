// Shared slices over immutable records. Prefix and remainder patterns
// adjust bounds without copying every element on each iterator step.
import {usize} from "./collection-map";

function bounds(begin:number,end:number,length:number){
  if(usize(begin)>usize(end)||end>length)throw RangeError("slice out of range");
}

// Reverse just the borrowed slice. Each inner sequence keeps its own
// order, and a short-circuit in the consumer never evaluates later rows.
// Fused take().enumerate().find_map(). No eager mapping, even when
// the initial limit exceeds the borrowed slice length.
class SlicePrefix<T>{
  constructor(private readonly data:readonly T[]){}
  take(n:number){return new TakenRows(this.data,false,Math.min(usize(n),this.data.length));}
}
// A take-only borrow never needs a reverse cursor. Keep its element
// type distinct when another iterator traverses a different slice.
export function slice_prefix<T>(data:readonly T[]){return new SlicePrefix(data);}
class TakenRows<T>{
  constructor(private data:readonly T[],private back:boolean,private limit:number){}
  enumerate(){return this;}
  find_map<U extends {}>(f:(index:number,item:T)=>U|null):U|null{
    const {data,back,limit}=this;
    for(let i=0;i<limit;i++){
      const result=f(i,data[back?data.length-1-i:i]);
      if(result!==null)return result;
    }
    return null;
  }
}
class SliceIter<T>{
  constructor(private readonly data:readonly T[],private readonly back:boolean){}
  take(n:number){return new TakenRows(this.data,this.back,Math.min(usize(n),this.data.length));}
  rev(){return new SliceIter(this.data,!this.back);}
  find_map<U extends {}>(f:(item:T)=>U|null):U|null{
    const {data,back}=this;
    for(let i=0;i<data.length;i++){
      const value=f(data[back?data.length-1-i:i]);
      if(value!==null)return value;
    }
    return null;
  }
  all(test:(item:T)=>boolean){
    const {data,back}=this;
    for(let i=0;i<data.length;i++)if(!test(data.at(back?data.length-1-i:i)!))return false;
    return true;
  }
  *flat_map<U>(f:(item:T)=>Iterable<U>){
    const {data,back}=this;
    for(let i=0;i<data.length;i++){
      for(const value of f(data[back?data.length-1-i:i]))yield value;
    }
  }
}
export function slice_iter<T>(data:readonly T[]){return new SliceIter(data,false);}

export class SharedSlice<T>{
  constructor(private readonly data:readonly T[]=[],private readonly begin=0,private readonly end=data.length){
    bounds(begin,end,data.length);
  }
  len(){return this.end-this.begin;}
  is_empty(){return this.begin===this.end;}
  at(index:number){
    const data=this.data,i=this.begin+usize(index);
    if(i>=this.end||i>=data.length)throw RangeError("slice index out of range");
    return data[i];
  }

  prefix(end:number){
    if(usize(end)>this.len())throw RangeError("prefix exceeds slice");
    return new SharedSlice(this.data,this.begin,this.begin+end);
  }
}

// Keep slices over records and over their inner elements separate.
// Mixing the two backing arrays loses the record shape in native AOT.
export class RecordSlice<T>{
  constructor(private readonly data:readonly T[]=[],private readonly begin=0,private readonly end=data.length){
    bounds(begin,end,data.length);
  }
  len(){return this.end-this.begin;}
  is_empty(){return this.begin===this.end;}
  at(index:number){
    const data=this.data,i=this.begin+usize(index);
    if(i>=this.end||i>=data.length)throw RangeError("slice index out of range");
    return data[i];
  }
  first(){return new First(this);}
  tail(){return new RecordSlice(this.data,this.begin+1,this.end);}
}

// The generated caller constrains the element type to Copy. Records
// crossing the borrowed slice boundary are read-only there.
class First<T>{
  constructor(private readonly slice:RecordSlice<T>){}
  copied(){return this;}
  or(other:T|null){return this.slice.is_empty()?other:this.slice.at(0);}
}

export class RecordVec<T>{
  private readonly data:T[]=[];
  push(value:T){this.data.push(value);}
  static as_slice<T>(vec:RecordVec<T>){return new RecordSlice(vec.data);}
  iter():readonly T[]{return this.data;}
}

class SliceOption<T>{
  constructor(private readonly value:RecordSlice<T>|undefined){}
  unwrap_or_default(){return this.value??new RecordSlice<T>();}
}
class VecOption<T>{
  constructor(private readonly value:RecordVec<T>|undefined){}
  into_flat_iter():readonly T[]{return this.value?.iter()??[];}
  unwrap_or_default(){return this.value??new RecordVec<T>();}
  map<U>(f:(v:RecordVec<T>)=>RecordSlice<U>){return new SliceOption(this.value?f(this.value):undefined);}
}

type Elements<V>=V extends RecordVec<infer T>?T:never;
export class RecordVecMap<K extends number,V extends RecordVec<unknown>>{
  private readonly entries=new Map<K,RecordVec<Elements<V>>>();
  static default<K extends number,V extends RecordVec<unknown>>(){return new RecordVecMap<K,V>();}
  entry(key:K){
    const k=usize(key) as K,entries=this.entries;
    return {or_default(){
      let v=entries.get(k);
      if(!v)entries.set(k,v=new RecordVec<Elements<V>>());
      return v;
    }};
  }
  get(key:K){return new VecOption(this.entries.get(usize(key) as K));}
  remove(key:K){
    const old=this.get(key);
    this.entries.delete(key);
    return old;
  }
  insert(key:K,value:RecordVec<Elements<V>>){
    this.entries.set(usize(key) as K,value);
  }
}

export interface OptionIterator<T>{ next(): T|null }

// Copy indices can share the same cursor through iter().copied(). Neither
// mapping nor a predicate is run until the downstream iterator pulls.
export class IndexValues<T extends number>{
  constructor(private readonly values:T[]){}
  iter(){return new IndexItems(this.values);}
  retain(test:(x:T)=>boolean){
    let to=0,from=0;
    try{
      while(from<this.values.length){
        const item=this.values.at(from)!;
        if(test(item)){
          if(to!==from)this.values.copyWithin(to,from,from+1);
          to++;
        }
        from++;
      }
    }finally{
      if(from>to)this.values.copyWithin(to,from);
      to+=this.values.length-from;
      this.values.splice(to);
    }
  }
}
class IndexItems<T extends number>{
  private pos=0;
  constructor(private readonly data:readonly T[]){}
  next(){return this.pos<this.data.length?this.data.at(this.pos++)!:null;}
  copied(){return this;}
  all(test:(x:T)=>boolean){
    for(let v=this.next();v!==null;v=this.next())if(!test(v))return false;
    return true;
  }
  map<U extends number>(project:(x:T)=>U){
    const it=this;
    return {filter(test:(x:U)=>boolean){
      return {collect(){
        const values:U[]=[];
        for(let v=it.next();v!==null;v=it.next()){
          const mapped=project(v);
          if(test(mapped))values.push(mapped);
        }
        return new IndexValues(values);
      }};
    }};
  }
  filter(test:(x:T)=>boolean){
    const it=this;
    return {reduce(combine:(a:T,b:T)=>T){
      let value:T|null=null;
      for(let v=it.next();v!==null;v=it.next()){
        if(test(v))value=value===null?v:combine(value,v);
      }
      return value;
    }};
  }
}

export function swap_slice<T>(items:T[],a:number,b:number){
  bounds(a,a+1,items.length);
  bounds(b,b+1,items.length);
  if(a===b)return;
  const saved=items.at(a)!;
  items.splice(a,1,items.at(b)!);
  items.splice(b,1,saved);
}
