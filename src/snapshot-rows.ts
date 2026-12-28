// IndexMap keys with an integer component and an interned list. The
// integer compares by value, the list by identity. Store insertion order
// separately so swap_remove always puts the final element in the gap.
class Entry<K,V>{
  constructor(public index:number,readonly key:K,public value:V){}
  replace(value:V){
    const prev=this.value;
    this.value=value;
    return prev;
  }
}
export interface Iterator<T>{next():T|null}
class Pairs<K,V>{
  private offset=0;
  private tail:Pairs<K,V>|null=null;
  constructor(private readonly entries:Entry<K,V>[]){}
  skip(n:number){
    if(!Number.isSafeInteger(n)||n<0)throw RangeError("invalid skip");
    this.offset=Math.min(this.entries.length,this.offset+n);
    return this;
  }
  chain(other:Pairs<K,V>){this.tail=other;return this;}
  into_iter(){return this;}
  copied(){return this;}
  next():[K,V]|null{
    if(this.offset<this.entries.length){
      const item=this.entries[this.offset++];
      if(!(item instanceof Entry))throw Error("missing entry");
      return [item.key,item.value];
    }
    return this.tail===null?null:this.tail.next();
  }
}
export class Entries<T extends [unknown,unknown]>{
  protected rows:Entry<T[0],T[1]>[]=[];
  iter(){return new Pairs(this.rows);}
  len(){return this.rows.length;}
  is_empty(){return this.rows.length===0;}
  push(key:T[0],value:T[1]){this.rows.push(new Entry(this.rows.length,key,value));}
  pop():[T[0],T[1]]|null{
    const item=this.rows.pop();
    return item instanceof Entry?[item.key,item.value]:null;
  }
  take(){
    const old=this.rows;
    this.rows=[];
    return new Pairs(old);
  }
}
type Key={readonly def_id:number;readonly args:object};
export class FxIndexMap<K extends Key,V> {
  private table=new Map<number,Map<object,Entry<K,V>>>();
  private rows:Entry<K,V>[]=[];
  private bucket(key:K){
    if(!Number.isSafeInteger(key.def_id)||key.def_id<0||!key.args||typeof key.args!=="object")
      throw TypeError("expected index and interned argument list");
    return this.table.get(key.def_id);
  }
  get_mut(key:K){
    const row=this.bucket(key)?.get(key.args);
    return row instanceof Entry?row:null;
  }
  insert(key:K,value:V){
    let bucket=this.bucket(key);
    if(!bucket){
      bucket=new Map();
      this.table.set(key.def_id,bucket);
    }
    const previous=bucket.get(key.args);
    if(previous instanceof Entry)return previous.replace(value);
    const row=new Entry(this.rows.length,key,value);
    bucket.set(key.args,row);
    this.rows.push(row);
    return null;
  }
  swap_remove(key:K){
    const bucket=this.bucket(key);
    if(!bucket)return null;
    const row=bucket.get(key.args);
    if(!(row instanceof Entry))return null;
    bucket.delete(key.args);
    if(bucket.size===0)this.table.delete(key.def_id);
    const last=this.rows.pop();
    if(!(last instanceof Entry))throw Error("missing row");
    if(row!==last){
      last.index=row.index;
      this.rows.splice(last.index,1,last);
    }
    return row.value;
  }
  iter(){return new Pairs(this.rows);}
  len(){return this.rows.length;}
  is_empty(){return this.rows.length===0;}
  take(){
    const iter=this.iter();
    this.rows=[];
    this.table.clear();
    return iter;
  }
}
