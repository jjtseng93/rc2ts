// resume_unwind accepts a boxed, type-erased payload. Keep one wrapper
// for both Box::new(marker) and the Err branch of catch_unwind, but
// always rethrow the original JS value across a catch boundary.
import type {fmt as protocol,Result as Outcome} from "./compat";
import {unwind,AssertUnwindSafe,thread,type Send} from "./unwind";

export const Box={
    new(value:Send){return new thread.Caught(value)}
};
export const panic:{
    AssertUnwindSafe:typeof AssertUnwindSafe;
    catch_unwind:typeof unwind.catch_unwind;
    resume_unwind:(value:thread.Caught)=>never;
}={
    AssertUnwindSafe,
    catch_unwind:unwind.catch_unwind,
    resume_unwind(value){return unwind.resume_unwind(value.inner)},
};
const boundary=panic;

export namespace std{
    export type FnOnce<T>=()=>T;
    export type Result<T,E>=Outcome<T,E>;
    export const panic:typeof boundary=boundary;
    export namespace fmt{
        export type Formatter=protocol.Formatter;
        export type Result=protocol.Result;
        export type Display<T>=protocol.Display<T>;
    }
    export namespace error{
        export function Error<T>(){
            return {source(_self:T):null{return null}};
        }
    }
    export function write(f:fmt.Formatter,literal:string):fmt.Result{
        return f.write_str(literal);
    }
}
