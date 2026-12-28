// Rust's tuple order for pairs of exact integer indices. Each adapter
// advances its input only when the caller requests another value.
type Pair=readonly [number,number];
export class IndexStream<T extends number>{
  constructor(private it:{next():T|null}){}
  map<U extends Pair>(f:(v:T)=>U){
    const it=this.it;
    return {collect(){
      const data:U[]=[];
      for(let v=it.next();v!==null;v=it.next())data.push(f(v));
      return new Pairs(data);
    }};
  }
}
export class Pairs<T extends Pair>{
  constructor(private data:T[]){}
  sort(){this.data.sort(([a,b],[x,y])=>a-x||b-y);}
  iter(){return new Items(this.data);}
  chunk_by(equal:(a:T,b:T)=>boolean){return new Chunks(this.data,equal);}
}
class Items<T extends Pair>{
  constructor(private data:T[]){}
  map<U extends number>(f:(v:T)=>U){return new Projection(this.data,f);}
}
class Projection<T extends Pair,U extends number>{
  constructor(private data:T[],private read:(v:T)=>U){}
  collect(){return this.data.map(this.read);}
}
class Chunks<T extends Pair>{
  private i=0;
  constructor(private data:T[],private equal:(a:T,b:T)=>boolean){}
  [Symbol.iterator](){return this;}
  next():IteratorResult<T[]>{
    const {data,equal}=this;
    let i=this.i;
    if(i===data.length)return {done:true,value:undefined};
    const begin=i++;
    while(i<data.length&&equal(data[i-1],data[i]))i++;
    this.i=i;
    return {done:false,value:data.slice(begin,i)};
  }
}
class Hit<V extends object>{
  constructor(private value:V|undefined){}
  map_or<T>(other:T,f:(v:V)=>T){return this.value===undefined?other:f(this.value);}
}
export class Lookup<K extends number,V extends object>{
  static default<K extends number,V extends object>(){return new Lookup<K,V>();}
  private data=new Map<K,V>();
  insert(key:K,value:V){const old=this.data.get(key);this.data.set(key,value);return old??null;}
  get(key:K){
    return new Hit(this.data.get(key));
  }
}

export class Unique<T extends number>{
  private data=new Set<T>();
  static default<T extends number>(){return new Unique<T>();}
  insert(value:T){
    const before=this.data.size;
    this.data.add(value);
    return before!==this.data.size;
  }
}
