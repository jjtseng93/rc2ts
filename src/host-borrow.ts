// A read shares the payload. A write requires exclusive access. Mapping
// moves the existing lease, so dropping the source guard after map() must
// not release the payload while a mapped guard still observes it.
import {sharedAtomicBuffer} from "./atomics";
import {Option} from "./std-checked";

export type Typed={readonly type_name:string};
class Cell<T extends Typed>{
  private readonly state=new Int32Array(sharedAtomicBuffer(4));
  constructor(public data:T|null,readonly name:string){}
  acquire(write:boolean,wait:boolean){
    for(;;){
      const n=Atomics.load(this.state,0);
      if(write?n===0:n>=0){
        if(n===0x7fffffff)throw Error("too many read guards");
        if(Atomics.compareExchange(this.state,0,n,write?-1:n+1)===n)return true;
      }else{
        if(!wait)return false;
        Atomics.wait(this.state,0,n);
      }
    }
  }
  release(write:boolean){
    if(write)Atomics.store(this.state,0,0);
    else Atomics.sub(this.state,0,1);
    Atomics.notify(this.state,0);
  }
}
class Lease<T extends Typed>{
  private live=true;
  constructor(protected readonly cell:Cell<T>,protected readonly write:boolean){}
  protected check(mutate=false){
    if(!this.live)throw Error("released lock");
    if(mutate&&!this.write)throw Error("shared borrow");
  }
  protected move(){
    this.check();
    this.live=false;
    return this.cell;
  }
  [Symbol.dispose](){
    if(this.live)this.move().release(this.write);
  }
}
export interface MappedReadGuard<T> extends Disposable { readonly value: Readonly<T> }
export class MappedWriteGuard<T extends Typed> extends Lease<T>{
  get value(){this.check();return Option(this.cell.data).unwrap();}
  set value(data:T){
    this.check(true);
    if(data.type_name!==this.cell.name)throw TypeError("different Rust type");
    this.cell.data=data;
  }
}
export class ReadGuard<T extends Typed> extends Lease<T>{
  is_none(){this.check();return this.cell.data===null;}
  as_ref(){this.check();return Option(this.cell.data);}
  protected project(value:T){
    this.check();
    if(this.cell.data!==value)throw Error("invalid guard projection");
    return new MappedWriteGuard(this.move(),this.write);
  }
  static map<T extends Typed>(g:ReadGuard<T>,f:(item:ReadGuard<T>)=>T):MappedReadGuard<T>{
    return g.project(f(g));
  }
}
export class WriteGuard<T extends Typed> extends ReadGuard<T>{
  as_mut(){this.check(true);return this.as_ref();}
  take(){
    this.check(true);
    const previous=Option(this.cell.data);
    this.cell.data=null;
    return previous;
  }
  static map<T extends Typed>(g:WriteGuard<T>,f:(item:WriteGuard<T>)=>T){
    return g.project(f(g));
  }
}
class WriteAttempt<T extends Typed>{
  constructor(private readonly cell:Cell<T>,private acquired:boolean){}
  expect(message:string){
    if(!this.acquired)throw Error(message);
    this.acquired=false;
    return new WriteGuard(this.cell,true);
  }
}
export class RwLock<V extends Typed|null>{
  private constructor(private readonly cell:Cell<NonNullable<V>>,readonly type:Typed){}
  static new<T extends Typed>(v:T|null):RwLock<T|null>{
    if(!v)throw Error("missing Rust type");
    return new RwLock<T|null>(new Cell<T>(v,v.type_name),{type_name:v.type_name});
  }
  borrow(){
    this.cell.acquire(false,true);
    return new ReadGuard(this.cell,false);
  }
  borrow_mut(){
    this.cell.acquire(true,true);
    return new WriteGuard(this.cell,true);
  }
  try_write(){
    return new WriteAttempt(this.cell,this.cell.acquire(true,false));
  }
}
export function panicDisplay(message:string,value:string):never{
  throw Error(message.replace("{}",()=>value));
}
