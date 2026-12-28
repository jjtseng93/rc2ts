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
  iter():readonly Readonly<{key:K,value:V}>[]{return this.rows}
}
