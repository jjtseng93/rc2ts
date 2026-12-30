// JS Atomics operations are sequentially consistent, including when Rust
// permits a weaker order. Reject orders that Rust disallows for load/store.
export enum Ordering { Relaxed, Release, Acquire, AcqRel, SeqCst }

function unsigned32(value:number):number {
  if(!Number.isInteger(value) || value<0 || value>0xffff_ffff) throw new RangeError("u32 out of range");
  return value;
}

export class AtomicU32 {
  private constructor(private readonly cells:Uint32Array) {}

  static new(value:number) {
    // This counter is local to one ParseSess and is never sent to a Worker.
    const cells=new Uint32Array(1);
    Atomics.store(cells,0,unsigned32(value));
    return new AtomicU32(cells);
  }

  swap(value:number,_order:Ordering) { return Atomics.exchange(this.cells,0,unsigned32(value)); }
  fetch_add(value:number,_order:Ordering) {
    return Atomics.add(this.cells,0,unsigned32(value));
  }
}

function unsigned(value:number | bigint):bigint {
  if (typeof value==="number") {
    if (value<0 || !Number.isSafeInteger(value)) throw new RangeError("u64 requires an exact unsigned integer");
    return BigInt(value);
  }
  if (typeof value!=="bigint" || value<0n || value>0xffff_ffff_ffff_ffffn)
    throw new RangeError("u64 out of range");
  return value;
}

export class AtomicU64 {
  private constructor(private readonly cells:BigUint64Array,private readonly shared:SharedArrayBuffer) {}

  static new(value:number | bigint):AtomicU64 {
    const shared=sharedAtomicBuffer(8);
    const cells=new BigUint64Array(shared);
    Atomics.store(cells,0,unsigned(value));
    return new AtomicU64(cells,shared);
  }

  static from(value:number | bigint):AtomicU64 {
    return AtomicU64.new(value);
  }

  // Workers share the backing memory, not the JS class instance.
  static fromShared(buffer:SharedArrayBuffer):AtomicU64 {
    if (!(buffer instanceof SharedArrayBuffer))throw new RangeError("AtomicU64 requires shared memory");
    const view=new BigUint64Array(buffer);
    if(view.length!==1)throw new RangeError("AtomicU64 requires eight shared bytes");
    return new AtomicU64(view,buffer);
  }

  sharedBuffer():SharedArrayBuffer {
    return this.shared;
  }

  load(order:Ordering):bigint {
    if (order!==Ordering.Relaxed && order!==Ordering.Acquire && order!==Ordering.SeqCst)
      throw new RangeError("invalid atomic load order");
    return Atomics.load(this.cells,0);
  }

  store(value:number | bigint,order:Ordering):void {
    if (order!==Ordering.Relaxed && order!==Ordering.Release && order!==Ordering.SeqCst)
      throw new RangeError("invalid atomic store order");
    Atomics.store(this.cells,0,unsigned(value));
  }

  fetch_add(value:number | bigint,_order:Ordering):bigint {
    return Atomics.add(this.cells,0,unsigned(value));
  }

  fetch_sub(value:number | bigint,_order:Ordering):bigint {
    return Atomics.sub(this.cells,0,unsigned(value));
  }

  compare_exchange(current:bigint,next:bigint,_success:Ordering,failure:Ordering):import("./compat").Result<bigint,bigint> {
    if(failure!==Ordering.Relaxed&&failure!==Ordering.Acquire&&failure!==Ordering.SeqCst)
      throw new RangeError("invalid compare_exchange failure order");
    const prior=Atomics.compareExchange(this.cells,0,unsigned(current),unsigned(next));
    return prior===current?{ok:true,value:prior}:{ok:false,error:prior};
  }

  // Always perform the read-modify-write, even if the existing value wins.
  private extremum(value:bigint,maximum:boolean):bigint {
    let old=Atomics.load(this.cells,0);
    for (;;) {
      const next=(maximum ? value>old : value<old) ? value : old;
      const observed=Atomics.compareExchange(this.cells,0,old,next);
      if (observed===old) return old;
      old=observed;
    }
  }

  fetch_min(value:number | bigint,_order:Ordering):bigint {
    return this.extremum(unsigned(value),false);
  }

  fetch_max(value:number | bigint,_order:Ordering):bigint {
    return this.extremum(unsigned(value),true);
  }
}

// Bun Native AOT currently reports one property-read for direct
// SharedArrayBuffer construction. Reflect.construct invokes the same fixed
// built-in once at allocation. Read-modify-write stays on native Atomics.
export function sharedAtomicBuffer(size:number):SharedArrayBuffer {
  return Reflect.construct(SharedArrayBuffer,[size]);
}
