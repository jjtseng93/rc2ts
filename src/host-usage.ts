// Function references belong to a single JS isolate. Its reference reads
// and replacements cannot interleave (no user code or awaits in between).
// Worker-local copies would silently miss another thread's swap, so reject
// creating or accessing a tracker off the main thread.
import {openSync,writeFileSync,closeSync} from "node:fs";

function mainThread(){
  if(!Bun.isMainThread)throw Error("function pointers cannot be shared between workers");
}
// The representation remembers which site produced the function. This
// separates the two actual fn targets at the call site without suppressing
// calls or changing identity when a saved reference is restored.
type Ptr<T>={readonly initial:(v:T)=>void}|{readonly callback:(v:T)=>void};
export class AtomicRef<T extends string>{
  #slot:Ptr<T>;
  private constructor(initial:Ptr<T>){mainThread();this.#slot=initial;}
  static new<T extends string>(initial:(v:T)=>void){
    if(typeof initial!=="function")throw TypeError("expected function");
    return new AtomicRef<T>(Object.freeze({initial}));
  }
  static callback<T extends string>(callback:(v:T)=>void):Ptr<T>{
    if(typeof callback!=="function")throw TypeError("expected function");
    return Object.freeze({callback});
  }
  swap(next:Ptr<T>){
    mainThread();
    if(!Object.isFrozen(next)||typeof ("initial" in next?next.initial:next.callback)!=="function")
      throw TypeError("expected immutable function reference");
    const previous=this.#slot;
    this.#slot=next;
    return previous;
  }
  invoke(feature:T){
    const ptr=this.deref();
    if("initial" in ptr)ptr.initial(feature);
    else ptr.callback(feature);
  }
  deref(){mainThread();return this.#slot;}
}

export class ClonedIter<T>{
  constructor(private readonly values:readonly T[],private pos=0){}
  clone(){return new ClonedIter(this.values,this.pos);}
  next():IteratorResult<T>{
    return this.pos<this.values.length?{done:false,value:this.values[this.pos++]}:{done:true,value:undefined};
  }
  [Symbol.iterator](){return this;}
}

// No conversion via f64. The supported Serialize records use only u128
// integers, UTF-8 strings, Option<String> and Vec of those records.
function decimal(_key:string,v:unknown){
  if(typeof v==="string"&&!v.isWellFormed())throw TypeError("invalid UTF-8");
  if(typeof v!=="bigint")return v;
  if(v<0n||v>=(1n<<128n))throw RangeError("u128");
  if(!("rawJSON" in JSON)||typeof JSON.rawJSON!=="function")throw Error("rawJSON unavailable");
  return JSON.rawJSON(v.toString());
}
export class MetricsFile{
  private fd=-1;
  private constructor(private path:string){}
  static create(path:string){
    if(!path.isWellFormed())throw TypeError("invalid UTF-8 path");
    return new MetricsFile(path);
  }
  async open(){this.fd=await Promise.try(openSync,this.path,"w");}
  async write(text:string){await Promise.try(writeFileSync,this.fd,text);}
  async close(){await Promise.try(closeSync,this.fd);}
}
export const JsonWriter={
  async to_writer<T extends object>(writer:MetricsFile,value:T){
      await writer.write(JSON.stringify(value,decimal));
  }
};
export const WallTime={
  // Date.now has millisecond resolution. Convert the integer count to
  // nanoseconds after entering bigint, before any scaling operation.
  now(){return BigInt(Date.now())*1000000n;},
  duration_since(time:bigint,epoch:bigint,message:string){
    if(time<epoch)throw RangeError(message);
    return time-epoch;
  }
};
