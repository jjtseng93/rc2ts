// Rust C strings have one trailing NUL. Decode only for Rust string
// formatting; storage and equality stay byte-based for non-UTF-8 inputs.
export type usize=number;
export type bool=boolean;
export type u8=number;
const panics=new WeakMap<object,string>();
export function panic(message:string):never {
  const error=Error(message);
  panics.set(error,message);
  throw error;
}
export function should_panic(check:()=>void,expected?:string){
  try{check();}catch(e){
    if(e instanceof Error&&panics.has(e)&&(expected===undefined||String(panics.get(e)).includes(expected)))return;
    throw e;
  }
  throw Error("test did not panic as expected");
}
export class Str {
  constructor(private readonly text:string){}
  len(){return Buffer.byteLength(this.text);}
  as_bytes():Uint8Array{return TextEncoder.prototype.encode.call(new TextEncoder(),this.text);}
  as_ptr(){return this.as_bytes();}
  toString(){return this.text;}
  to_string(){return this.text;}
}
export namespace u8{
  export function array(byte:u8,n:usize){
    const buf=new Uint8Array(n);
    if(byte)Uint8Array.prototype.fill.call(buf,byte);
    return buf;
  }
}

// A capacity of N includes the final NUL. Use one allocation for the
// inline case and grow the buffer only after crossing that boundary.
export class SmallVec<A extends [u8,usize]=[u8,usize]> {
  constructor(private bytes:Uint8Array,private used:usize,private inlineCapacity:usize){}
  static with_capacity(n:usize){return new SmallVec(new Uint8Array(n),0,0);}
  len(){return this.used;}
  view(){return Uint8Array.prototype.subarray.call(this.bytes,0,this.used);}
  private reserve(len:number){
    if(len<=this.bytes.length)return;
    const data=new Uint8Array(Math.max(Number(len),Number(this.bytes.length)*2));
    Uint8Array.prototype.set.call(data,this.bytes);
    this.bytes=data;
  }
  extend_from_slice(src:Uint8Array){
    const len=Number(this.used)+Number(src.length);
    this.reserve(len);
    Uint8Array.prototype.set.call(this.bytes,src,Number(this.used));
    this.used=len;
  }
  push(v:A[0]){
    this.reserve(Number(this.used)+1);
    this.bytes[Number(this.used)]=v;
    this.used=Number(this.used)+1;
  }
  toString(){return "["+Uint8Array.prototype.join.call(this.view(),", ")+"]";}
  spilled(){return Number(this.bytes.length)>Number(this.inlineCapacity);}
  static from_buf_and_len(b:Uint8Array,len:number){
    if(len>b.length)panic("invalid length");
    return new SmallVec(b,len,b.length);
  }
  static from_vec<N extends usize>(src:SmallVec,n:N){return new SmallVec<[u8,N]>(src.bytes,src.used,n);}
  static from_slice<N extends usize>(src:Uint8Array,n:N){
    const buffer=new SmallVec<[u8,N]>(new Uint8Array(Math.max(src.length,n)),0,n);
    buffer.extend_from_slice(src);
    return buffer;
  }
}
export const Vec=SmallVec;
export abstract class Deref<T,V>{
  protected readonly data:V;
  protected constructor(value:{data:V}){this.data=value.data;}
  abstract deref():T;
  // The supported wrapper never mutates its private storage after
  // construction. Sharing it across Clone is unobservable.
  clone():this{return this;}
}

export namespace ffi {
  export function literal(text:string){
    const raw=TextEncoder.prototype.encode.call(new TextEncoder(),text+"\0");
    return CStr.checked(raw);
  }
  export class CString {
    private constructor(private text:string){}
    static new(text:string){return new CString(text);}
    unwrap(){
      if(this.text.includes("\0"))panic("called unwrap on an interior NUL");
      return this;
    }
    as_c_str(){return literal(this.text);}
  }
  export class CStr {
    private constructor(private raw:Uint8Array){}
    static checked(raw:Uint8Array){
      const {Err}=CStr.from_bytes_with_nul(raw);
      if(Err!==null)panic(Err);
      return new CStr(raw);
    }
    // The verified Rust guards inspect only the Err branch. Avoid
    // allocating an unused successful view for each validation.
    static from_bytes_with_nul(input:SmallVec|Uint8Array){
      const b=input instanceof SmallVec?input.view():input;
      const len=input instanceof SmallVec?input.len():input.length;
      const i=Number(Uint8Array.prototype.indexOf.call(b,0));
      if(i<0)return {Err:"data provided is not nul terminated"};
      if(i+1!==len)return {Err:"data provided contains an interior nul byte at byte position "+i};
      return {Err:null};
    }
    // Do not expose the wrapper's owned allocation at the JS boundary.
    static from_bytes_with_nul_unchecked(data:SmallVec){
      const bytes=new Uint8Array(data.len());
      Uint8Array.prototype.set.call(bytes,data.view());
      return new CStr(bytes);
    }
    to_string_lossy(){
      return Buffer.from(this.raw).toString("utf8").slice(0,-1);
    }
    to_bytes_with_nul(){return this.raw;}
    as_ptr(){return this.raw;}
    equals(other:CStr){return Bun.deepEquals(this.raw,other.raw,true);}
  }
}

class Chunks {
  constructor(private parts:Uint8Array[]){}
  copied(){return new Copied(this.parts);}
}
class Copied{
  constructor(private parts:Uint8Array[]){}
  collect<N extends usize>(Type:typeof SmallVec,n:N){
    const v=new Type<[u8,N]>(new Uint8Array(n),0,n);
    for(const chunk of this.parts)v.extend_from_slice(chunk);
    return v;
  }
}
export class IntoIterator<T>{
  constructor(private values:T[]){}
  into_iter(){return this;}
  flat_map(f:(s:T)=>Uint8Array){return new Chunks(this.values.map(f));}
}
export type CStr=ffi.CStr;
