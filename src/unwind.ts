import type {$Result} from "./std-checked";

// A Rust local with a destructor stays live through its lexical scope.
// The JS using protocol disposes in reverse order even on a thrown panic.
export abstract class Drop<Self=unknown> {
  abstract drop(this:Self):void;
  [Symbol.dispose](this:Drop<Self>&Self){this.drop();}
}

export namespace thread {
  // The payload stays opaque until a checked marker match or a rethrow.
  export class Caught {
    constructor(readonly inner:unknown){}
    is(marker:object){return Object.is(this.inner,marker);}
  }
  export class Result<T>{
    constructor(private readonly inner:readonly [true,T,undefined]|readonly [false,undefined,unknown]){}
    is_ok(){return this.inner[0];}
    is_err(){return !this.inner[0];}
    unwrap(){
      if(!this.inner[0])throw Error("called Result::unwrap() on an Err value",{cause:this.inner[2]});
      return this.inner[1];
    }
    map_err<E>(op:(value:Caught)=>E):$Result<T,E>{
      if(this.inner[0])return {ok:true,value:this.inner[1]};
      return {ok:false,error:op(new Caught(this.inner[2]))};
    }
    unwrap_err(){
      if(this.inner[0])throw Error("called Result::unwrap_err() on an Ok value");
      return this.inner[2];
    }
  }
}

// Resume propagates the original, already-boxed panic payload. The
// synchronous catching boundary also accepts null and undefined as errors.
export namespace unwind {
  export function resume_unwind(payload:unknown):never{throw payload;}
  export function catch_unwind<R>(func:()=>R):thread.Result<R>{
    // Exactly one activation. Rust closures here take no parameters.
    try{return new thread.Result<R>([true,Array.from({length:1},func)[0],undefined]);}
    catch(error){return new thread.Result<R>([false,undefined,error]);}
  }
}

export function named<F extends Function>(name:string,fn:F){
  Object.defineProperty(fn,"name",{value:name,configurable:true});
  return fn;
}

// Each macro expansion passes a different function item. A synchronous
// native callback keeps a single closure shape without erasing dispatch.
// Only unary Rust functions returning () are eligible.
export function forward<T>(fn:(value:T)=>void){
  return (value:T)=>[value].forEach(fn);
}

// The Send bound on panic payloads is static. Limit structural construction
// to primitives, arrays and plain data records. No Worker transfer occurs.
export type Send=null|undefined|boolean|number|string|bigint|readonly Send[]|{readonly [field:string]:Send};

// AssertUnwindSafe is a transparent promise from the Rust caller. The
// closure is passed on without being invoked until catch_unwind starts.
export function AssertUnwindSafe<T>(value:T){return value;}
