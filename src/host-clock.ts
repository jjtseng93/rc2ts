import type {FxHashSet} from "./compat";
export class Instant {
 private constructor(private nanos:bigint){}
 static now(){return new Instant(process.hrtime.bigint());}
 duration_since(origin:Instant){return new Duration(this.nanos>origin.nanos?this.nanos-origin.nanos:0n);}
}
class Duration {
 constructor(private nanos:bigint){}
 as_micros(){return this.nanos/1000n;}
}
// A Bun worker owns its JS objects. A local, synchronous borrow follows
// NoSync semantics and rejects re-entry even for a read. No cross-worker
// locking is implied. A temporary contains call releases on expression exit,
// whereas a mutable guard lives through the emitter call and unwinding.
class SetGuard<T extends FxHashSet<string>>{
  private active=true;
  constructor(private readonly keys:T,private readonly release:()=>void){}
  private check(){if(!this.active)throw Error("released lock");}
  contains(value:Parameters<T["contains"]>[0]){
    this.check();
    try{return this.keys.contains(value);}finally{this[Symbol.dispose]();}
  }
  insert(value:Parameters<T["insert"]>[0]){this.check();return this.keys.insert(value);}
  remove(value:Parameters<T["remove"]>[0]){this.check();return this.keys.remove(value);}
  [Symbol.dispose](){
    if(!this.active)return;
    this.active=false;
    this.release();
  }
}

export class BorrowState {
  private held=false;
  acquire(){
    if(this.held)throw Error("lock was already held");
    this.held=true;
    return ()=>{this.held=false;};
  }
}

export class Lock<T extends FxHashSet<string>> {
  private readonly state=new BorrowState();
  private constructor(private readonly keys:T){}
  static new<T extends FxHashSet<string>>(keys:T){return new Lock(keys);}
  private acquire(){
    return new SetGuard(this.keys,this.state.acquire());
  }
  borrow(){return this.acquire();}
  borrow_mut(){return this.acquire();}
}

import type {FxHashMap} from "./flow";
class MapGuard<K,V>{
  private active=true;
  constructor(private readonly map:FxHashMap<K,V>,private readonly release:()=>void){}
  private check(){if(!this.active)throw Error("released lock");}
  len(){this.check();return this.map.len();}
  insert(k:K,v:V){this.check();return this.map.insert(k,v);}
  get(k:K){this.check();return this.map.get(k);}
  [Symbol.dispose](){if(this.active){this.active=false;this.release();}}
}
export class MapLock<T> {
  private state=new BorrowState();
  private constructor(private value:T){}
  static new<K,V>(value:FxHashMap<K,V>){return new MapLock(value);}
  lock<K,V>(this:MapLock<FxHashMap<K,V>>){return new MapGuard(this.value,this.state.acquire());}
}
