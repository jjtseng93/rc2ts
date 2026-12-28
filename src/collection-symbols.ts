// Only an immutable, Copy two-index key can be stored by this view. Do
// not pack it into a number (the combined integer can require 64 bits).
export interface DefId { readonly index:number; readonly krate:number }
class Id implements DefId{constructor(readonly index:number,readonly krate:number){}}
export class DefIdMap<T extends {}>{
  static from<T extends {}>(items:Mapped<T>){
    const map=new DefIdMap<T>();
    items.fill(map);
    return map;
  }
  private readonly rows=new Map<number,Map<number,T>>();
  insert(id:DefId,value:T){
    let row=this.rows.get(id.krate);
    if(!row)this.rows.set(id.krate,row=new Map());
    const old=row.get(id.index);
    row.set(id.index,value);
    return old??null;
  }
  get(id:DefId){return this.rows.get(id.krate)?.get(id.index)??null;}
}

// Entry positions in an IndexMap stay fixed when a key is overwritten.
// Keep a read-only view, avoiding an eager copy of each borrowed table.
class Entry<K,V>{constructor(readonly key:K,public value:V){}}
export class SymbolIdMap<K extends string,V extends DefId>{
  private readonly byName=new Map<K,Entry<K,DefId>>();
  private readonly order:Entry<K,DefId>[]=[];
  insert(key:K,input:V){
    const value=new Id(input.index,input.krate);
    const found=this.byName.get(key);
    if(found){
      const old=found.value;
      found.value=value;
      return old;
    }
    const entry=new Entry(key,value);
    this.byName.set(key,entry);
    this.order.push(entry);
    return null;
  }
  get(key:K){return this.byName.get(key)?.value??null;}
  iter():readonly Readonly<Entry<K,DefId>>[]{return this.order;}
}

// Local IDs are Copy keys. Distinct JS wrappers around the same local
// index identify the same slot. Only map-to-map conversion is exposed.
// Visit in backing storage order. The Rust input map is unordered and
// mapped values must therefore be independent of traversal order.
type Local={readonly local_def_index:number};
type Mapped<T extends {}>={fill(map:DefIdMap<T>):void};
class LocalItems<K extends Local,V>{
  constructor(private keys:K[],private values:V[]){}
  map<T extends {}>(update:(key:K,value:V)=>{id:DefId,mapped:T}):Mapped<T>{
    const keys=this.keys,values=this.values;
    return {fill(dest){
      for(let i=0;i<keys.length;i++){
        const {id,mapped}=update(keys[i],values.at(i)!);
        dest.insert(id,mapped);
      }
    }};
  }
}
export class LocalDefIdMap<V extends {},K extends Local=Local>{
  private readonly inner=new Map<number,number>();
  private readonly keys:K[]=[];
  private readonly values:V[]=[];
  insert(key:K,value:V){
    const index=key.local_def_index;
    const old=this.inner.get(index);
    if(old===undefined){
      this.inner.set(index,this.keys.length);
      this.keys.push(key);
      this.values.push(value);
      return null;
    }
    const previous=this.values.at(old)!;
    this.values.splice(old,1,value);
    return previous;
  }
  get(key:Local){
    const i=this.inner.get(key.local_def_index);
    return i===undefined?null:this.values.at(i)!;
  }
  index(key:Local){
    const i=this.inner.get(key.local_def_index);
    if(i===undefined)throw RangeError("no entry found for key");
    return this.values.at(i)!;
  }
  items(){return new LocalItems(this.keys,this.values);}
}
