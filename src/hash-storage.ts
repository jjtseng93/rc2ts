// Hash + Eq keys use JS scalar equality or the canonical reference of an
// interned value. A structural record must be interned by its producer.
import {Option} from "./compat";

class Value<V> {
  constructor(readonly value:V){}
}

// std uses hashbrown 0.17.1. Model its raw table's observable reservation,
// not the private allocation strategy of Bun's Map. This insert/clear-only
// interface has no deleted slots, so growth_left = capacity - len.
function capacityFor(items:number,bytes:number,width:number){
  if(items<15){
    const min=width===16&&bytes<=1?14:width===16&&bytes<=3||width===8&&bytes<=1?7:3;
    const needed=Math.max(items,min);
    return needed<4?3:needed<8?7:14;
  }
  let n=28;
  while(n<items)n*=2;
  if(!Number.isSafeInteger(n)||n*bytes>Number.MAX_SAFE_INTEGER)throw RangeError("capacity overflow");
  return n;
}

export class HashMap<K,V> {
  static with_capacity_and_hasher<K,V>(cap:number,hasher:"FxBuildHasher") {
    if(hasher!=="FxBuildHasher")throw TypeError("unsupported hasher");
    const map=HashMap.default<K,V>();
    map.reserve(cap);
    return map;
  }
  private readonly data=new Map<K,Value<V>>();
  private allocated=0;
  private constructor(private readonly bytes:number,private readonly width:number){}
  static default<K,V>(bytes=16,width=process.arch==="x64"?16:8){
    if(!Number.isSafeInteger(bytes)||bytes<0||!Number.isSafeInteger(bytes*16))throw RangeError("invalid bucket layout");
    if(width!==16&&width!==8)throw RangeError("invalid control group width");
    return new HashMap<K,V>(bytes,width);
  }
  len(){return this.data.size;}
  capacity(){return this.allocated;}
  is_empty(){return this.data.size===0;}
  reserve(extra:number){
    const items=this.data.size+extra;
    if(!Number.isSafeInteger(items)||!Number.isSafeInteger(extra)||extra<0)throw RangeError("invalid reserve");
    if(items>this.allocated)this.allocated=capacityFor(items,this.bytes,this.width);
  }
  insert(key:K,value:V){
    // RawTable::find_or_find_insert_index reserves before testing the
    // existing key. At full capacity even replacement grows the table.
    this.reserve(1);
    const previous=this.get(key);
    this.data.set(key,new Value(value));
    return Option(previous);
  }
  get(key:K){return this.data.get(key)??null;}
  clear(){this.data.clear();}
}
export class HashSet<T> {
  private readonly data=new Set<T>();
  static default<T>(){return new HashSet<T>();}
  is_empty(){return this.data.size===0;}
  insert(value:T){
    const before=this.data.size;
    this.data.add(value);
    return this.data.size!==before;
  }
  contains(value:T){return this.data.has(value);}
  clear(){this.data.clear();}
}
