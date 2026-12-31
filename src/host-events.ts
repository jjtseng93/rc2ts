import {Ordering,AtomicU64 as Atomic} from "./atomics";
import {thread} from "./unwind";
import {settled} from "./host-fs-sync";
export {Ordering};
export {AssertUnwindSafe} from "./unwind";
export {black_box} from "./std-checked";
export type bool=boolean;
export type u32=number;
export type u64=bigint;
export type i64=bigint;
export function u32(x:bigint){return Number(BigInt.asUintN(32,x));}
export function u64(x:number){
    if((x>>>0)!==x)throw RangeError("u32");
    return BigInt(x);
}
export function min(a:bigint,b:bigint){return a<b?a:b;}
export function println(line:string){console.log(line);}

// Each execution runs one generated program in its own module graph.
// The input generator creates no child threads. Do not model worker-shared
// panic hooks or cross-worker references with JS module state.
export type Cell<T>=Slot<T>;
export const Cell={new<T>(t:T){return new Slot(t);},get<T>(cell:Slot<T>){return cell.get();}};
class Slot<T>{
    constructor(private value:T){}
    get(){return this.value;}
    set(t:T){this.value=t;}
    with<R>(f:(cell:Cell<T>)=>R){return f(this);}
}
export function thread_local<T>(cell:Cell<T>){return cell;}
class AtomicLog {
    private readonly slots:Atomic[]=[];
    constructor(size:number,init:()=>Atomic){
        for(let i=0;i<size;i++)this.slots.push(init());
    }
    get(index:bigint){return index>=0n&&index<this.len()?this.slots.at(Number(index)):undefined;}
    len(){return BigInt(this.slots.length);}
    slice(lo:bigint,hi:bigint){
        if(lo<0n||lo>hi||hi>this.len())throw RangeError("slice");
        return this.slots.slice(Number(lo),Number(hi));
    }
}
export const AtomicU64={new(n:number){return Atomic.new(n);},array(size:number,init:()=>Atomic){return new AtomicLog(size,init);}};
export type AtomicUsize=Atomic;
export const AtomicUsize=Atomic;
export abstract class Drop {
    readonly _0:u32;
    constructor(n:u32){u64(n);this._0=n;}
}
type Panic=string;
type Hook=(p:Panic)=>void;
let hook:Hook|null=null,panicking=false;
// Keep the signal private. A host callback may throw a string identical
// to the payload, including while the panic hook is running.
const signal=Symbol("panic");
let payload="";
export function panic(message:string):never{
    const p=message;
    const nested=panicking;
    panicking=true;
    try{if(hook)[p].forEach(hook);}
    catch(error){panicking=nested;throw error;}
    if(nested)process.abort();
    payload=p;
    throw signal;
}
export namespace panic_api{
    export function set_hook(f:Hook){if(panicking)throw Error("panic hook during unwind");hook=f;}
    export function catch_unwind<R>(f:()=>R){
        try{return new thread.Result<R>([true,Array.from({length:1},f)[0],undefined]);}
        catch(e){
            if(e!==signal||!panicking)throw e;
            panicking=false;
            const message=payload;
            payload="";
            return new thread.Result<R>([false,undefined,message]);
        }
    }
}
export const Box={new(f:Hook){return f;}};
export function unreachable():never{return panic("internal error: entered unreachable code");}

// A tuple wrapper implementing the rust-call ABI presents the unboxed
// argument list to its method. Do not forward the JS callback index as
// the first argument to an empty Rust tuple.
const boundary={
    set_hook:panic_api.set_hook,
    catch_unwind<R>(f:{"rust-call":(...args:[])=>R}|(()=>R)){
        const call:()=>R=typeof f==="function"?f:Reflect.get(f,"rust-call");
        return panic_api.catch_unwind(()=>invoke(call));
    }
};
// The supported callbacks are synchronous. Promise.try performs the
// zero-argument call immediately, including when several closures with
// different captures instantiate one generic implementation.
function invoke<R>(f:()=>R){return settled(Promise.try(f));}
export default {
    panic:boundary,Box,println,invoke,
    // The panic! macro and the std::panic module occupy distinct Rust
    // namespaces. Keep their operations distinct in the JS value space.
    panic_(message="explicit panic"):never{return panic(message);},
    assert(condition:boolean,message="assertion failed"){
        if(!condition)panic(message);
    }
};

class Argument{
    constructor(private text:string){}
    parse(){return this;}
    unwrap(){
        if(!/^[+-]?[0-9]+$/.test(this.text))return panic("invalid i64");
        const n=BigInt(this.text);
        if(BigInt.asIntN(64,n)!==n)return panic("i64 out of range");
        return n;
    }
}
class Parsed {
    constructor(private value:bigint|undefined){}
    unwrap_or(n:bigint){return this.value??n;}
}
class Word {
    constructor(private text:string|undefined){}
    map(f:(a:Argument)=>bigint){return new Parsed(this.text===undefined?undefined:f(new Argument(this.text)));}
}
// Count the program as argv[0]. Bun keeps its own launcher first, even
// in a compiled program. Pointer-sized arithmetic never goes through f64.
function signed(bits:number){
    const MAX=(1n<<BigInt(bits-1))-1n;
    return {
        MAX,MIN:-MAX-1n,
        cast(value:bigint){return BigInt.asIntN(bits,value);},
        add(a:bigint,b:bigint){
            const sum=BigInt(a)+BigInt(b);
            if(BigInt.asIntN(bits,sum)!==sum)panic("attempt to add with overflow");
            return sum;
        }
    };
}
export const isize=signed(64),isize32=signed(32);
export const std={panic:boundary,process:{abort():never{return process.abort();}},env:{
    args(){
        return {count(){return BigInt(Array.from(Bun.argv,String).length-1);},nth(i:number){
            let pos=0;
            for(const arg of Array.from(Bun.argv,String))if(pos++===i+1)return new Word(arg);
            return new Word(undefined);
        }};
    }
}};
