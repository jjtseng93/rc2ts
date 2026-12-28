import {BorrowState} from "./host-clock";
import {clone} from "./undo-log";

export type Hash=string|number|bigint|boolean;
export interface Clone{clone():this}

export class RecordMap<K,V extends object>{
  constructor(private readonly copyRow:(v:V)=>V){}
  private readonly data=new Map<K,V>();
  get(k:K){return this.data.get(clone(k));}
  insert(k:K,v:V){this.data.set(clone(k),v);}
  clone(){
    const copy=new RecordMap<K,V>(this.copyRow);
    for(const [k,v] of this.data)copy.insert(k,this.copyRow(v));
    return copy;
  }
}
// Single-worker Lock. The lookup callback runs while the guard is held,
// even if a nested clone or a dependency read attempts to re-enter.
export class LocalMap<T>{
  private readonly state=new BorrowState();
  private constructor(private readonly table:T){}
  static new<K,V extends object>(table:RecordMap<K,V>){return new LocalMap(table);}
  borrow<K,V extends object>(this:LocalMap<RecordMap<K,V>>){return new Temporary(this.table,this.state.acquire());}
  borrow_mut<K,V extends object>(this:LocalMap<RecordMap<K,V>>){return this.borrow();}
}
class Temporary<K,V extends object>{
  constructor(private readonly table:RecordMap<K,V>,private readonly release:()=>void){}
  private open=true;
  private consume(){
    if(!this.open)throw Error("released lock");
    this.open=false;
  }
  clone(){this.consume();try{return this.table.clone();}finally{this.release();}}
  get<U extends {}>(k:K,read:(value:V)=>U):U|null{
    this.consume();
    try{const v=this.table.get(k);return v===undefined?null:read(v);}
    finally{this.release();}
  }
  insert(k:K,v:V){this.consume();try{this.table.insert(k,v);}finally{this.release();}}
}

function cloneable<T>(value:T):value is T & Clone {
  return value!==null&&typeof value==="object"&&typeof (value as Partial<Clone>).clone==="function";
}
export function cloneField<T>(value:T):T{
  if(!cloneable(value))throw TypeError("expected Clone");
  return value.clone();
}
