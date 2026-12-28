// Only an immutable, Copy two-index key can be stored by this view. Do
// not pack it into a number (the combined integer can require 64 bits).
export interface DefId { readonly index:number; readonly krate:number }
class Id implements DefId{constructor(readonly index:number,readonly krate:number){}}
export class DefIdMap<T extends string>{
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
// index identify the same slot. No iterator exposes an insertion order.
type Local={readonly local_def_index:number};
export class LocalDefIdMap<V extends {}>{
  private readonly inner=new Map<number,V>();
  insert(key:Local,value:V){
    const index=key.local_def_index;
    const old=this.inner.get(index);
    this.inner.set(index,value);
    return old??null;
  }
  get(key:Local){return this.inner.get(key.local_def_index)??null;}
}
