// Adapt ordinary Vec<u8> arrays to the checked decoder. On failure the
// owned conversion returns the original vector, with no second byte copy.
import {$decodeUTF8} from "./std-file-bytes";
import {malformed,Utf8Error} from "./std-utf8";
import {Cow} from "./std-cow-values";
import type {Result} from "./compat";
export {Utf8Error};
export class FromUtf8Error{
  constructor(private readonly bytes:number[],private readonly issue:Utf8Error){}
  as_bytes():readonly number[]{return this.bytes;}
  into_bytes(){return this.bytes;}
  utf8_error(){return this.issue;}
  to_string(){return this.issue.to_string();}
  toString(){return this.to_string();}
}
function result<E extends Utf8Error|FromUtf8Error>(){
  return class Decoded<Ok extends boolean>{
    private constructor(readonly ok:Ok,private readonly data:string|null,private readonly fault:E|null){}
    static success(data:string){return new Decoded(true,data,null);}
    static failure(fault:E){return new Decoded(false,null,fault);}
    get value(){
      if(this.data===null)throw TypeError("no value on Err");
      return this.data;
    }
    get error(){
      if(this.fault===null)throw TypeError("no error on Ok");
      return this.fault;
    }
    unwrap(){return this.expect("called Result::unwrap() on an Err value");}
    expect(why:string){
      if(this.ok)return this.value;
      const fault=this.error;
      throw Error(why+": "+String(fault));
    }
    unwrap_err(){
      if(!this.ok)return this.error;
      throw Error("called Result::unwrap_err() on an Ok value: "+this.value);
    }
  };
}
const Shared=result<Utf8Error>(),Owned=result<FromUtf8Error>();
export function from_utf8(input:readonly number[]){
  const bytes=Uint8Array.from(input);
  try{return Shared.success($decodeUTF8(bytes));}
  catch(e){
    if(!(e instanceof TypeError))throw e;
    return Shared.failure(malformed(bytes));
  }
}
function owned(input:number[]){
  const bytes=Uint8Array.from(input);
  try{return Owned.success($decodeUTF8(bytes));}
  catch(e){
    if(!(e instanceof TypeError))throw e;
    return Owned.failure(new FromUtf8Error(input,malformed(bytes)));
  }
}
const lossy=new TextDecoder("utf-8",{ignoreBOM:true});
function lossyText(bytes:Uint8Array){return String(TextDecoder.prototype.decode.call(lossy,bytes));}
function from_utf8_lossy(input:readonly number[]):Cow<string>{
  const bytes=Uint8Array.from(input);
  try{return Cow.Borrowed($decodeUTF8(bytes));}
  catch(e){
    if(!(e instanceof TypeError))throw e;
    return Cow.Owned(lossyText(bytes));
  }
}
function from_utf8_lossy_owned(input:number[]){return lossyText(Uint8Array.from(input));}
function unwrap<T,E extends Utf8Error|FromUtf8Error>(r:Result<T,E>,why="called Result::unwrap() on an Err value"):T{
  if(r.ok)return r.value;
  const fault=r.error;
  throw Error(why+": "+String(fault));
}
function unwrap_err<T,E>(r:Result<T,E>):E{
  if(!r.ok)return r.error;
  throw Error("called Result::unwrap_err() on an Ok value: "+String(r.value));
}
function into_bytes(source:string){return Array.from(Buffer.from(source));}
export const Utf8={from_utf8:owned,from_utf8_lossy,from_utf8_lossy_owned,into_bytes,unwrap,unwrap_err};
