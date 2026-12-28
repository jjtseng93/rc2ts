// Pair keys have already been converted to their interned components.
// Nested maps provide equality. The order vector tracks insertion order
// even when entries with unrelated first components are interleaved.
type Key={readonly first:object;readonly second:object};
export class PairIndexMap<K extends Key,V>{
  private readonly storage=new Map<object,Map<object,number>>();
  private readonly rows:{key:K,value:V}[]=[];
  static default<K extends Key,V>(){return new PairIndexMap<K,V>()}
  entry(key:K){
    const rows=this.rows;
    let group=this.storage.get(key.first);
    if(group===undefined){
      group=new Map();this.storage.set(key.first,group);
    }
    const targets=group;
    return {or_insert(value:V){
      const prev=targets.get(key.second);
      if(prev!==undefined){
        if(prev<0||prev>=rows.length)throw Error("invalid entry");
        return rows[prev].value;
      }
      const row={key,value};
      targets.set(key.second,rows.length);
      rows.push(row);
      return value;
    }};
  }
  clone(){
    const copy=new PairIndexMap<K,V>();
    for(const row of this.rows)copy.entry(row.key).or_insert(row.value);
    return copy;
  }
  into_iter(){
    const rows=this.rows;
    return {for_each(f:(row:{key:K,value:V})=>void){for(const row of rows)f(row)}};
  }
  iter():readonly Readonly<{key:K,value:V}>[]{return this.rows}
}

// Fixed-width pairs can be encoded without converting an arbitrary
// caller record to JSON. Keep all 64 bits, including high crate indices.
function word(n:number){
  if(!Number.isInteger(n)||n<0||n>0xffffffff)throw RangeError("expected u32");
  return BigInt(n);
}
export class WordIndexMap<K,V extends object>{
  private readonly table=new Map<bigint,V>();
  constructor(private readonly hi:(key:K)=>number,private readonly lo:(key:K)=>number){}
  entry(key:K){
    const k=word(this.hi(key))<<32n|word(this.lo(key));
    const table=this.table;
    return {or_insert_with(create:()=>V){
      const prev=table.get(k);
      if(prev!==undefined)return prev;
      const value=create();
      table.set(k,value);
      return value;
    }};
  }
}
