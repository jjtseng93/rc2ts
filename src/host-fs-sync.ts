// Promise.try invokes a synchronous node:fs operation before it returns.
// Bun exposes its completion immediately. Check the status separately so
// that a rejected value, including undefined, can never count as success.
// As in $pathCall, a fresh Map supplies one argument to a native callback.
import {mkdirSync,rmSync,readlinkSync,realpathSync,writeFileSync,renameSync,linkSync,copyFileSync,readFileSync,writeSync} from "node:fs";
const status:typeof Bun.peek.status=Reflect.get(Bun.peek,"status");
export function settled<T>(request:Promise<T>):T{
  const state=new Map<Promise<T>,string>().getOrInsertComputed(request,status);
  const value=new Map<Promise<T>,unknown>().getOrInsertComputed(request,Bun.peek);
  if(state==="fulfilled")return value as T;
  void Promise.prototype.catch.call(request,()=>{});
  if(state==="rejected")throw value;
  throw TypeError("expected a synchronous filesystem operation");
}
type ReadPath=(path:string,opts:{encoding:"buffer"})=>Uint8Array;
const realpathNative:ReadPath=Reflect.get(realpathSync,"native");
const readLinkSync:ReadPath=readlinkSync;
export function mkdirAll(p:string){settled(Promise.try(mkdirSync,p,{recursive:true}));}
export function removeAll(p:string){settled(Promise.try(rmSync,p,{recursive:true}));}
export function move(from:string,to:string){settled(Promise.try(renameSync,from,to));}
export function hardLink(from:string,to:string){settled(Promise.try(linkSync,from,to));}
export function copy(from:string,to:string){settled(Promise.try(copyFileSync,from,to));}
export function write(p:string,data:string|Uint8Array){settled(Promise.try(writeFileSync,p,data));}
export function canonical(p:string){return settled(Promise.try(realpathNative,p,{encoding:"buffer"}));}
export function readLink(p:string){return settled(Promise.try(readLinkSync,p,{encoding:"buffer"}));}
const writeSlice:(fd:number,data:Uint8Array,offset:number,length:number)=>number=writeSync;
const readBytes:(path:string)=>Uint8Array=readFileSync;
export function read(p:string){return settled(Promise.try(readBytes,p));}
export function writeSome(fd:number,data:Uint8Array,offset:number,length:number){
  return settled(Promise.try(writeSlice,fd,data,offset,length));
}
