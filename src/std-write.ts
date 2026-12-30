import {writeSync as $writeSync} from "node:fs";
import {$format} from "./std-print";

// A pending Bun.write can be lost on process::exit. Resume a partial
// synchronous write at a byte offset, even in the middle of a UTF-8 scalar.
const $write:(fd:number,data:Uint8Array,from:number,count:number)=>number=$writeSync;
const $encoder=new TextEncoder();
function $writeAll(fd:number,text:string){
    const bytes=TextEncoder.prototype.encode.call($encoder,text);
    for(let at=0;at<bytes.length;){
        const n=Number(Reflect.apply($write,undefined,[fd,bytes,at,bytes.length-at]));
        if(!(n>0))throw Error("failed to write whole buffer");
        at+=n;
    }
}
export function print(format:string,...args:(string|number|boolean)[]){
    $writeAll(1,$format(format,args));
}
export function eprint(format:string,...args:(string|number|boolean)[]){
    $writeAll(2,$format(format,args));
}
