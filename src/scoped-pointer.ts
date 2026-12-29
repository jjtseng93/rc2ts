// scoped_tls is synchronous and local to a single worker. No worker transfer
// or asynchronous continuation inherits a reference from this slot.
class Slot<T> {
  private active:T|undefined;
  is_set(){return this.active!==undefined;}
  with<R>(f:(value:T)=>R){
    if(this.active===undefined)throw Error("thread local not set");
    return f(this.active);
  }
  set<R>(value:T,f:()=>R){
    const saved=this.active;
    this.active=value;
    try{return f();}finally{this.active=saved;}
  }
}
export const scoped_tls={scoped_thread_local<T>(){return new Slot<T>();}};

class Ptr<T> {
  constructor(private value:T|null){}
  is_null(){return this.value===null;}
  deref(){
    if(this.value===null)throw Error("null pointer");
    return this.value;
  }
}
export class Cell<T>{
  constructor(private value:T|null){}
  get(){return new Ptr(this.value);}
  set(value:T|null){this.value=value;}
}

const release=Symbol();
class Borrow<T> {
  private live=true;
  constructor(private data:T,private cell:RefCell<T>){}
  get value(){if(!this.live)throw Error("borrow ended");return this.data;}
  [Symbol.dispose](){if(this.live){this.live=false;this.cell[release]();}}
}
export class RefCell<T> {
  private count=0;
  constructor(private data:T){}
  [release](){this.count=this.count===-1?0:this.count-1;}
  borrow(){
    if(this.count<0)throw Error("already mutably borrowed");
    this.count++;
    return new Borrow(this.data,this);
  }
  borrow_mut(){
    if(this.count!==0)throw Error("already borrowed");
    this.count=-1;
    return new Borrow(this.data,this);
  }
}

// Keep arithmetic on the original u64. JSON sees only the exact wire
// representation of the Rust field. No callback escapes to JSON.stringify.
export class Size {
  readonly num_bits:number|object;
  readonly #bits:bigint;
  protected constructor(bits:bigint){
    if(typeof bits!=="bigint"||bits<0n||bits>0xffff_ffff_ffff_ffffn)throw RangeError("usize out of range");
    this.#bits=bits;
    if(bits<=9007199254740991n)this.num_bits=Number(bits);
    else{
      if(!("rawJSON" in JSON)||typeof JSON.rawJSON!=="function")throw Error("rawJSON unavailable");
      this.num_bits=JSON.rawJSON(bits.toString());
    }
  }
  protected get _num_bits(){return this.#bits;}
}

// Keep the callback and its result in the same slot. Bun can distinguish
// the call sites even when an enum and records share one TLS accessor.
// The input remains a synchronous generic fn, never a captured global value.
type SlotFn<T,R>=(x:T)=>R;
type Args<T,R>=
  | {f:SlotFn<T,R>,allocation?:R}
  | {v:SlotFn<T,R>,index?:R}
  | {m:SlotFn<T,R>,record?:R}
  | {s:SlotFn<T,R>,scalar?:R}
  | {e:SlotFn<T,R>,tag?:R};

export function scopedFn<T>(invoke:<R>(f:SlotFn<T,R>)=>R){
  function apply<R>(slot:Args<T,R>){
    invoke(cx=>{
      if("m" in slot)slot.record=slot.m(cx);
      else if("s" in slot)slot.scalar=slot.s(cx);
      else if("f" in slot)slot.allocation=slot.f(cx);
      else if("v" in slot)slot.index=slot.v(cx);
      else slot.tag=slot.e(cx);
    });
  }
  return {
    f<R>(f:SlotFn<T,R>){const slot:Args<T,R>={f};apply(slot);return slot.allocation!;},
    v<R>(v:SlotFn<T,R>){const slot:Args<T,R>={v};apply(slot);return slot.index!;},
    m<R>(m:SlotFn<T,R>){const slot:Args<T,R>={m};apply(slot);return slot.record!;},
    s<R>(s:SlotFn<T,R>){const slot:Args<T,R>={s};apply(slot);return slot.scalar!;},
    e<R>(e:SlotFn<T,R>){const slot:Args<T,R>={e};apply(slot);return slot.tag!;},
  };
}
