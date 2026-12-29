// Fixed width unsigned words stay in bigint. Only lengths and array
// offsets cross into the JS safe integer domain.
import {Ok,Err,panic as fail,type Result} from "./compat";
import * as word from "./host-words";
export {Ok};
export type str=string;
export type usize=number;
export function usize(x:bigint){
  const v=Number(x);
  if(!Number.isSafeInteger(v)||v<0)throw RangeError("usize");
  return v;
}
export function panic():never{return fail("explicit panic");}
export {assert_eq} from "./std-deep";
type ErrorKind="Empty"|"InvalidDigit"|"PosOverflow";
function parse(text:string,base:number,max:bigint):Result<bigint,ErrorKind>{
  const n=parseUnsigned(text,base,max);
  return typeof n==="bigint"?Ok(n):Err(n);
}
export function parseUnsigned(text:string,base:number,max:bigint):bigint|ErrorKind{
  if(!Number.isInteger(base)||base<2||base>36)throw RangeError("radix must lie in [2, 36]");
  if(!text.length)return "Empty";
  let i=Number(text[0]==="+"),n=0n;
  if(i===text.length)return "InvalidDigit";
  for(;i<text.length;i++){
    const c=text.charCodeAt(i),v=c>=48&&c<=57?c-48:c>=65&&c<=90?c-55:c>=97&&c<=122?c-87:-1;
    if(v<0||v>=base)return "InvalidDigit";
    n=n*BigInt(base)+BigInt(v);
    if(n>max)return "PosOverflow";
  }
  return n;
}
export type u128=bigint;
export namespace u128{
  export const MAX=word.u128.MAX;
  export function from_str_radix(text:string,base:usize){return parse(text,base,MAX);}
}
export type u64=bigint;
export namespace u64{
  export const MAX=word.u64.MAX;
  export function from_str_radix(text:string,base:usize){return parse(text,base,MAX);}
}
export type u32=bigint;
export namespace u32{
  export const MAX=word.u32.MAX;
  export function from_str_radix(text:string,base:usize){return parse(text,base,MAX);}
}
export namespace ascii {
  export type Chars<N extends number=number>=Uint8Array & {readonly size?:N};
  export const Char={Digit0:48};
  export function repeat<N extends number>(ch:number,n:N):Chars<N>{
    const out=new Uint8Array(n);out.fill(ch);return out;
  }
  export function as_str(data:Uint8Array){
    let output="";
    for(let i=0;i<data.length;i++)output+=String.fromCharCode(data[i]);
    return output;
  }
}
class Bytes {
  constructor(readonly value:Uint8Array){}
  as_ascii(){
    for(let i=0;i<this.value.length;i++)if(this.value[i]>=128)return null;
    return this.value;
  }
}
export function b(text:str){
  const values:number[]=[];
  for(let i=0;i<text.length;i++){
    const code=text.charCodeAt(i);
    if(code>255)throw RangeError("not a byte");
    values.push(code);
  }
  return new Bytes(Uint8Array.from(values));
}

export namespace std.ops {
  export interface Deref<T,Target>{deref(self:T):Target}
}
export interface AsRef<T,Self>{as_ref(self:Self):T}
export namespace fmt{
  export type Result=import("./compat").Result<void,Error>;
  export interface Formatter<T>{write_str(value:T):Result}
  export interface Display<T>{fmt(self:T,f:Formatter<T>):Result}
}

export class Into<T>{
  constructor(private readonly value:T){}
  into(){return this.value;}
}
export function radix(base:usize,max=Number.MAX_SAFE_INTEGER){
  if(!Number.isSafeInteger(base)||base<2||base>max)throw RangeError("invalid radix");
  return BigInt(base);
}
