// A Rust local with a destructor stays live through its lexical scope.
// The JS using protocol disposes in reverse order even on a thrown panic.
export abstract class Drop {
  abstract drop():void;
  [Symbol.dispose](){this.drop();}
}

export namespace thread {
  export class Result<T>{
    constructor(private readonly inner:{ok:true;value:T}|{ok:false;error:unknown}){}
    is_ok(){return this.inner.ok;}
    is_err(){return !this.inner.ok;}
    unwrap(){
      if(!this.inner.ok)throw Error("called Result::unwrap() on an Err value",{cause:this.inner.error});
      return this.inner.value;
    }
    unwrap_err(){
      if(this.inner.ok)throw Error("called Result::unwrap_err() on an Ok value");
      return this.inner.error;
    }
  }
}

// Resume propagates the original, already-boxed panic payload. The
// synchronous catching boundary also accepts null and undefined as errors.
export const unwind={
  resume_unwind(payload:unknown):never{throw payload;},
  catch_unwind<R>(func:()=>R):thread.Result<R>{
    // Exactly one activation. Rust closures here take no parameters.
    try{return new thread.Result<R>({ok:true,value:Array.from({length:1},func)[0]});}
    catch(error){return new thread.Result<R>({ok:false,error});}
  },
};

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
