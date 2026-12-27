// IndexMap replaces only the value of an occupied entry. Keep its first
// position and compare the verified integer fields, not JS object identity.
// The translator admits only plain numeric IDs and Copy + Eq records whose
// entire representation consists of those IDs. No custom Hash/Eq impls.
export class FxIndexMap<K extends number|object,V>{
  static default<K extends number|object,V>(){return new FxIndexMap<K,V>();}
  entry(key:K){
    const encoded=this.encode(key);
    return new Entry(this.table,encoded.text,encoded.key);
  }
  private readonly table=new Map<string,[K,V]>();
  private encode(key:K){
    if(typeof key==="number"&&Number.isSafeInteger(key))return {text:String(key),key};
    if(!key||typeof key!=="object")throw TypeError("expected an integer key or record");
    const entries=Object.entries(key);
    if(!entries.length)throw TypeError("empty key");
    const copy=Object.fromEntries(entries);
    for(const n of Object.values(copy))if(typeof n!=="number"||!Number.isSafeInteger(n))throw TypeError("invalid integer field");
    // A Rust field name is an identifier. It cannot contain a comma, so
    // the built-in tuple ordering by "field,number" is independent of the
    // numeric values, including when one name is a prefix of another.
    entries.sort();
    const text=JSON.stringify(entries);
    return {text,key:copy as K};
  }
  insert(key:K,value:V):V|null{
    const {text:code,key:copy}=this.encode(key),pair=this.table.get(code);
    if(pair){
      const previous=pair[1];
      this.table.set(code,[pair[0],value]);
      return previous;
    }
    this.table.set(code,[typeof copy==="number"?copy:Object.freeze(copy),value]);
    return null;
  }
  len(){return this.table.size;}
  get(key:K):V|null{
    const pair=this.table.get(this.encode(key).text);
    return pair?pair[1]:null;
  }
  *values(){for(const pair of this.table.values())yield pair[1];}
  iter():IterableIterator<readonly [K,V]>{return this.table.values();}
  [Symbol.iterator](){return this.iter();}
}

class Entry<K extends number|object,V>{
  constructor(private readonly table:Map<string,[K,V]>,private readonly code:string,private readonly key:K){}
  or_insert_with(make:()=>V):V{
    const pair=this.table.get(this.code);
    if(pair)return pair[1];
    const value=make();
    this.table.set(this.code,[typeof this.key==="number"?this.key:Object.freeze(this.key),value]);
    return value;
  }
}
