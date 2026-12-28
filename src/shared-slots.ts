// A registry belongs to all agents using the same shared counter. Each
// agent has its own keys. The grammar admits only constant, side-effect
// free initializers. Keep registration and per-thread data in separate
// monomorphic cells so number loads cannot become pointer loads in AOT.
import {sharedAtomicBuffer} from "./atomics";
import {NonZero} from "./std-checked";

export class Tuple<T>{
  constructor(readonly _0:T){}
  clone(){return this;}
}
class Const<T>{
  constructor(private readonly value:T|null){}
  eq(rhs:Const<T>){return this.value===rhs.value;}
}
export const ptr={Const,null(){return null;}};

export type FnMut<T,U>=(value:T)=>U;
export interface Deref<T>{deref():T}
export interface Default<T>{default():T}
class ThreadKey<T>{
  constructor(private readonly record:T){}
  with<A,B>(f:(value:T)=>[A,B]):[A,B];
  with<R>(f:(value:T)=>R):R;
  with<R>(f:(value:T)=>R):R{return f(this.record);}
}
class RegistryKey<T>{
  constructor(private readonly cell:T){}
  with<A,B>(f:(value:T)=>[A,B]):[A,B];
  with<R>(f:(value:T)=>R):R;
  with<R>(f:(value:T)=>R):R{return f(this.cell);}
}
class Reference<T>{
  constructor(private value:T){}
  get(){return this.value;}
  set(next:T){this.value=next;}
}
class ScalarCell<T>{
  constructor(private value:T){}
  get(){return this.value;}
  set(next:T){this.value=next;}
}
export interface LocalCell<T>{get():T;set(t:T):void}
export const LocalCell={
  new<T>(value:T):LocalCell<T>{return new Reference(value);},
  num(value:number):LocalCell<number>{return new ScalarCell(value);},
};
export const thread_local={
  cell<T>(initialize:()=>T){return new RegistryKey(initialize());},
  record<T>(initialize:()=>T){return new ThreadKey(initialize());},
};
class Borrow<T extends {clone():T}>{
  constructor(private readonly value:T|null){}
  is_some(){return this.value!==null;}
  cloned(){return new Borrow(this.value===null?null:this.value.clone());}
  expect(message:string){if(this.value===null)throw Error(message);return this.value;}
}
class Insert{
  constructor(private readonly inserted:boolean){}
  ok(){return this.inserted?undefined:null;}
}
export class OnceCell<T extends {clone():T}>{
  private value:T|null=null;
  static new<T extends {clone():T}>(){return new OnceCell<T>();}
  get(){return new Borrow(this.value);}
  set(value:T){
    if(this.value!==null)return new Insert(false);
    this.value=value;
    return new Insert(true);
  }
}

// The shared count is a u32 encoded in a signed atomic word. The first
// word protects the second. Unlock on both explicit drop and scope exit.
class CountGuard{
  private active=true;
  constructor(private readonly words:Int32Array){}
  get _0(){
    if(!this.active)throw Error("released count guard");
    return Atomics.load(this.words,1)>>>0;
  }
  set _0(value:number){
    if(!this.active)throw Error("released count guard");
    if(value<0||value>0xffffffff||!Number.isInteger(value))throw RangeError("counter overflow");
    Atomics.store(this.words,1,value);
  }
  [Symbol.dispose](){
    if(!this.active)return;
    this.active=false;
    Atomics.store(this.words,0,0);
    Atomics.notify(this.words,0,1);
  }
}
export function drop(guard:CountGuard){guard[Symbol.dispose]();}
export class CountMutex<T extends number>{
  private readonly words:Int32Array;
  private constructor(readonly buffer:SharedArrayBuffer){
    this.words=new Int32Array(buffer);
  }
  static new(value:number){
    const mutex=new CountMutex<number>(sharedAtomicBuffer(8));
    Atomics.store(mutex.words,1,value);
    return mutex;
  }
  static fromShared(buffer:SharedArrayBuffer){
    if(!(buffer instanceof SharedArrayBuffer)||buffer.byteLength!==8)throw TypeError("invalid registry");
    return new CountMutex<number>(buffer);
  }
  lock(){
    while(Atomics.compareExchange(this.words,0,0,1)!==0)Atomics.wait(this.words,0,1);
    return new CountGuard(this.words);
  }
}

export class Values<T> implements IterableIterator<T>{
  private i=0;
  constructor(private readonly size:number,read:(i:number)=>T){this.#read=read;}
  #read:(i:number)=>T;
  next():IteratorResult<T,undefined>{
    return this.i<this.size?{done:false,value:this.#read(this.i++)}:{done:true,value:undefined};
  }
  [Symbol.iterator](){return this;}
}
class Source<T>{
  constructor(private readonly list:T[]){}
  map<U>(f:(value:T)=>U){
    return new Values(this.list.length,i=>f(this.list.at(i)!));
  }
}
class Range {
  constructor(private readonly from:number,private readonly to:number){}
  map<T>(f:(value:number)=>T){
    // This fully consumed pipeline calls the initializer in index order.
    // The second map only wraps an initialized value for cache alignment.
    const indices:number[]=[];
    for(let i=this.from;i<this.to;i++)indices.push(i);
    const values=indices.map(f);
    return {map<U>(g:(value:T)=>U){
      return {collect(){return new Owned(values.map(g));}};
    }};
  }
}
class Owned<T>{
  constructor(readonly rows:T[]){}
  get_unchecked(i:number):T{
    if(i<0||i>=this.rows.length)throw RangeError("index outside slice");
    const rows=this.rows;
    if(!Array.isArray(rows))throw TypeError('invalid slice');
    const value=rows[Number(i)];
    if(value===undefined)throw RangeError("missing element");
    return value;
  }
  into_vec(){return this;}
  into_iter(){return new Source(this.rows);}
}
export type OwnedBox<T extends unknown[]>=Owned<T[number]>;
export function range(from:number,to:number){return new Range(from,to);}

// Structured cloning a JS object would create unrelated state in each
// agent. Only explicitly shared slots may cross this host boundary.
export type SharedSlots={slots:SharedArrayBuffer[];counter:SharedArrayBuffer};
export function shareSlots<T>(locals:Owned<[T]>,limit:NonZero<number>,counter:CountMutex<number>):SharedSlots{
  const slots=locals.rows.map(([v])=>{
    if(!(v instanceof SharedArrayBuffer))throw TypeError("slots require SharedArrayBuffer");
    return v;
  });
  if(slots.length!==limit.get())throw RangeError("invalid shared slot count");
  return {slots,counter:counter.buffer};
}
export function openSlots(handle:SharedSlots){
  const thread_limit=NonZero.new(handle.slots.length);
  if(!thread_limit)throw RangeError("empty shared slots");
  const items=handle.slots.map((v):[SharedArrayBuffer]=>{
    if(!(v instanceof SharedArrayBuffer))throw TypeError("invalid shared slot");
    return [v];
  });
  return {locals:new Owned(items),limit:thread_limit,counter:CountMutex.fromShared(handle.counter)};
}
