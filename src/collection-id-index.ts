import type {DefId} from "./collection-symbols";
// Tuple fields may hold unrelated types. Named accessors preserve their
// individual types even when nested inside the entry API.
export class Pair<A,B>{
  constructor(private readonly left:A,private readonly value:B){}
  get first(){return this.left;}
  get second(){return this.value;}
}
export class Key implements DefId{
  constructor(readonly krate:number,readonly index:number){}
}
function code(id:DefId){
  if(!("krate" in id)||!("index" in id))throw TypeError("expected a definition ID");
  for(const n of [id.krate,id.index]){
    if(!Number.isInteger(n)||n<0||n>0xffff_ffff)throw RangeError("invalid definition ID");
  }
  return String(id.krate)+":"+id.index;
}
export class IdIndexMap<K extends DefId,V extends {}>{
  static default<K extends DefId,V extends {}>(){return new IdIndexMap<K,V>();}
  private table=new Map<string,V>();
  private order:Key[]=[];
  entry(key:K){
    if(!("krate" in key)||!("index" in key))throw TypeError("expected a definition ID");
    return new Entry(this.table,this.order,new Key(key.krate,key.index));
  }
  get(key:K){return this.table.get(code(key))??null;}
  insert(key:K,value:V){
    if(!("krate" in key)||!("index" in key))throw TypeError("expected a definition ID");
    const k=code(key),old=this.table.get(k);
    if(old===undefined)this.order.push(new Key(key.krate,key.index));
    this.table.set(k,value);
    return old??null;
  }
  len(){return this.table.size;}
  into_iter(){return new IndexedRows(this.order,this.table);}
  *iter(){for(const id of this.order)yield {id:new Key(id.krate,id.index),value:this.table.get(code(id))!};}
}
class Entry<V extends {}>{
  constructor(private table:Map<string,V>,private order:Key[],private key:Key){}
  or_insert(value:V){
    const k=code(this.key),old=this.table.get(k);
    if(old!==undefined)return old;
    this.table.set(k,value);
    this.order.push(this.key);
    return value;
  }
  or_insert_with(make:()=>V){
    const k=code(this.key),old=this.table.get(k);
    if(old!==undefined)return old;
    const value=make();
    this.table.set(k,value);
    this.order.push(this.key);
    return value;
  }
}
// Rust slice::Iter::copied for Copy keys. Defer filtering and pair
// construction until collect, preserving the order of mixed effects.
export class CopiedRows<T> implements IterableIterator<T>{
  private nextIndex=0;
  constructor(private readonly items:readonly T[]){}
  [Symbol.iterator](){return this;}
  next():IteratorResult<T>{
    if(this.nextIndex>=this.items.length)return {done:true,value:undefined};
    return {done:false,value:this.items[this.nextIndex++]};
  }
  filter_map<U extends {}>(filter:(value:T)=>U|null){
    return new Filtered(this,filter);
  }
}
class Filtered<T,U extends {}>{
  constructor(private input:CopiedRows<T>,private filter:(value:T)=>U|null){}
  map<K extends DefId,V extends {}>(project:(value:U)=>[K,V]){
    return new Mapped(this.input,this.filter,project);
  }
}
class Mapped<T,U,K extends DefId,V extends {}>{
  constructor(private input:CopiedRows<T>,private filter:(value:T)=>U|null,private project:(value:U)=>[K,V]){}
  collect(){
    const out=IdIndexMap.default<K,V>();
    for(const item of this.input){
      const result=this.filter(item);
      if(result!==null){
        const [key,value]=this.project(result);
        out.insert(key,value);
      }
    }
    return out;
  }
}
// The only consumer of these rows is extend. Iterate one input at a time
// when it is called, and commit each successful projection immediately.
class IndexedRows<V>{
  constructor(private order:readonly Key[],private table:Map<string,V>){}
  map<K extends DefId,T extends {}>(project:(id:Key,value:V)=>[K,T]){
    return new Projected<K,T>(out=>{
      for(const row of this.order){
        const [key,value]=project(new Key(row.krate,row.index),this.table.get(code(row))!);
        out.insert(key,value);
      }
    });
  }
}
class Projected<K extends DefId,T extends {}>{
  constructor(readonly fill:(out:JoinMap<K,T>)=>void){}
}
// Keep joined records distinct from borrowed query maps. Sharing the
// storage class mixes declarations, implementations, pairs and both
// aggregate shapes in a single AOT Map value slot.
export class JoinMap<K extends DefId,V extends {}>{
  static default<K extends DefId,V extends {}>(){return new JoinMap<K,V>();}
  private table=new Map<string,V>();
  private order:Key[]=[];
  entry(key:K){
    if(!("krate" in key)||!("index" in key))throw TypeError("expected a definition ID");
    return new Slot(this.table,this.order,new Key(key.krate,key.index));
  }
  extend(items:Projected<K,V>){items.fill(this);}
  insert(id:K,item:V){
    if(!("krate" in id)||!("index" in id))throw TypeError();
    const k=code(id);
    if(!this.table.has(k))this.order.push(new Key(id.krate,id.index));
    this.table.set(k,item);
  }
  *iter(){for(const id of this.order)yield {id:new Key(id.krate,id.index),value:this.table.get(code(id))!};}
}
class Slot<V extends {}>{
  constructor(private table:Map<string,V>,private order:Key[],private key:Key){}
  or_insert_with(make:()=>V){
    const k=code(this.key),old=this.table.get(k);
    if(old!==undefined)return old;
    const value=make();
    this.table.set(k,value);
    this.order.push(this.key);
    return value;
  }
}
