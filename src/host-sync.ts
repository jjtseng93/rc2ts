// Rust Relaxed operations can use the host's stronger ordering. Just the
// state byte is shared memory. The JS payload remains in its Bun worker.
import {Ordering,sharedAtomicBuffer} from "./atomics";
import type {Result,u8} from "./compat";

class Exchange {
  constructor(private old:u8,private succeeded:boolean){}
  is_ok(){return this.succeeded;}
  eq(rhs:Result<u8,u8>){
    return rhs.ok?this.succeeded&&this.old===rhs.value:!this.succeeded&&this.old===rhs.error;
  }
}
export class AtomicU8 {
  private readonly byte=new Uint8Array(sharedAtomicBuffer(1));
  static new(value:u8){
    const a=new AtomicU8();
    Atomics.store(a.byte,0,value);
    return a;
  }
  load(order:Ordering){
    if(order===Ordering.Release||order===Ordering.AcqRel)throw Error("invalid atomic load");
    return Atomics.load(this.byte,0);
  }
  compare_exchange(current:u8,next:u8,_success:Ordering,failure:Ordering){
    if(failure===Ordering.Release||failure===Ordering.AcqRel)throw Error("invalid exchange failure order");
    const old=Atomics.compareExchange(this.byte,0,current,next);
    return new Exchange(old,old===current);
  }
}

class Guard<T>{
  private held=true;
  constructor(private readonly byte:Uint8Array,private payload:T){}
  get value(){
    if(!this.held)throw Error("released lock");
    return this.payload;
  }
  [Symbol.dispose](){
    if(!this.held)return;
    this.held=false;
    Atomics.store(this.byte,0,0);
  }
}
export class Mutex<T>{
  private readonly byte=new Uint8Array(sharedAtomicBuffer(1));
  private constructor(private readonly data:T){}
  static new<T>(data:T){return new Mutex(data);}
  try_lock(){
    if(Atomics.compareExchange(this.byte,0,0,1)!==0)return null;
    return new Guard(this.byte,this.data);
  }
}

// Only the empty table constructor is needed. Never shares an array across
// shards or across independent calls to Default::default.
export type HashTable<T>=T[];
export const HashTable={default():HashTable<never>{return [];}};

// Keep the lock and the array in different slots. In a mixed constructor
// call Bun Native must not infer a single receiver for Mutex and Array.
export type Payload<M>={
  [K in keyof M]:M[K] extends readonly unknown[]?{kind:K;many:M[K]}:{kind:K;one:M[K]}
}[keyof M];
export const Payload={
  one<K extends string>(kind:K){return <T>(one:T)=>({kind,one,many:undefined});},
  many<K extends string>(kind:K){return <T extends unknown[]>(many:T)=>({kind,one:undefined,many});}
};

// Keep synchronization dependencies local to the translated modules that
// use locks. A shared handle retains its payload in the current JS worker.
export type Arc<T extends object> = T;
export const Arc = {
  new<T extends object>(value:T):Arc<T> { return value; },
  clone<T extends object>(value:Arc<T>):Arc<T> { return value; },
};
export {Ordering} from "./atomics";
export {type u8,type u64,type bool,type usize,assert,panic,Err,Box,NonZero,Option,Vec,Some,None} from "./compat";
export {type Typed,type MappedReadGuard,MappedWriteGuard,ReadGuard,WriteGuard,RwLock,panicDisplay} from "./host-borrow";
export {LocalMap,RecordMap,cloneField,type Hash as ScalarHash,type Clone as OwnedClone} from "./collection-borrow";
import {env,Option as optional} from "./compat";
export {OnceLock} from "./once-lock";
export const std={env:{var_os(name:string){return optional(env.var(name)??null);}}};

// Format the debug argument after evaluating the other arguments. Its
// implementation is allowed to trigger further queries.
export function panicDebug(message:string,node:{debug():string},text?:string):never{
  const open=message.indexOf("{"),end=message.indexOf("}",open);
  const tail=message.slice(end+1);
  throw Error(message.slice(0,open)+node.debug()+(text===undefined?tail:tail.replace("{}",()=>text)));
}
export {Tuple,type FnMut,OnceCell,type Deref,ptr,CountMutex,thread_local,type OwnedBox,Values,range,type Default,drop} from "./shared-slots";
export {LocalCell as Cell} from "./shared-slots";
export {scopedFn,Size,Cell as PtrCell,RefCell,scoped_tls} from "./scoped-pointer";
export {type FnOnce,call,Read,Enum,size_of,u128 as ReadU128,i128 as ReadI128,Ok as ReadOk,
    type Option as ReadOption,type Result as ReadResult} from "./public-read";
