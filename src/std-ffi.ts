// The ABI shim passes borrowed byte views, never JS numbers as addresses.
// The native owner of a foreign handle is responsible for dereferencing it.
export type {fmt} from "./compat";
export type {u8,u32,u64,bool,usize as size_t} from "./compat";
export type c_char=number;
export type c_uint=number;
export type FnOnce<T>=(value:T)=>void;
export type String=string;
export class Result<T,E>{
  constructor(readonly state:import("./std-checked").$Result<T,E>){}
  get ok(){return this.state.ok;}
  get value(){return this.expect("not Ok");}
  get error(){
    const r=this.state;
    if(r.ok)throw Error("not Err");
    return r.error;
  }
  expect(message:string):T{
    const r=this.state;
    if(!r.ok)throw Error(message);
    return r.value;
  }
}
export function Ok<T>(value:T){return new Result<T,never>({ok:true,value});}
export function Err<E>(error:E){return new Result<never,E>({ok:false,error});}
export interface TryFrom<U,T>{try_from(value:U):Result<T,U>}
export type PhantomData<T>={readonly marker?:T};
export const PhantomData={};
export type Option<T>=T|null;
export function Some<T>(t:T):T{return t;}
export const None=null;
export type Vec<T extends number>=Uint8Array;
export type $const<T>=T extends number?Uint8Array:
  T extends Uint8Array?readonly T[]:T extends ptr.Opaque?T|null:ptr.Ref<T>;
export type $mut<T>=T|null;

export namespace ptr {
  export class Opaque {
    readonly #handle:object;
    constructor(handle:object){this.#handle=handle;}
    handle(){return this.#handle;}
  }
  // Only identical backing types may cross the opaque boundary.
  export class Ref<T>{
    constructor(readonly value:T){}
    cast(){return this;}
  }
  export function from_ref<T>(value:T){return new Ref(value);}
  export function deref<T>(reference:Ref<T>):T{return reference.value;}
}

export namespace slice {
  export function from_raw_parts(bytes:Uint8Array,length:number):Uint8Array{
    if(!Number.isSafeInteger(length)||length<0||length>Number(bytes.byteLength))
      throw RangeError("invalid byte slice length");
    return Uint8Array.prototype.subarray.call(bytes,0,length);
  }
}

// The only supported mutable borrow is one synchronous extend_from_slice.
// Each write copies now, including incomplete UTF-8. Decode once on consume.
export class RefCell<T extends Uint8Array>{
  private storage=new Uint8Array(0);
  private used=0;
  private live=true;
  private check(){if(!this.live)throw ReferenceError("expired byte buffer");}
  borrow_mut(){this.check();return this;}
  extend_from_slice(bytes:T){
    this.check();
    const end=this.used+Number(bytes.length);
    if(end>this.storage.length){
      const grown=new Uint8Array(Math.max(16,end,2*this.storage.length));
      Uint8Array.prototype.set.call(grown,this.storage);
      this.storage=grown;
    }
    Uint8Array.prototype.set.call(this.storage,bytes,this.used);
    this.used=end;
  }
  into_inner():Uint8Array{
    this.check();
    const result=Uint8Array.prototype.subarray.call(this.storage,0,this.used);
    this.close();
    return result;
  }
  close(){if(this.live){this.live=false;this.storage=new Uint8Array(0);}}
}

export abstract class Owner{
  abstract readonly bytes:RefCell<Uint8Array>;
  static default<T extends Owner>(this:new()=>T){return new this();}
  [Symbol.dispose](){this.bytes.close();}
}

export class FromUtf8Error{
  constructor(private readonly bytes:Uint8Array){}
  into_bytes(){return this.bytes;}
}

const decoder=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true});
export const String={
  from_utf8(bytes:Uint8Array):Result<string,FromUtf8Error>{
    try{return Ok(TextDecoder.prototype.decode.call(decoder,bytes));}
    catch(error){
      if(!(error instanceof TypeError))throw error;
      return Err(new FromUtf8Error(bytes));
    }
  }
};

// CString owns a NUL-terminated allocation. Its payload is arbitrary bytes,
// including invalid UTF-8. Only the &str boundary performs UTF-8 encoding.
class CheckedCString{
  constructor(private readonly value:CString|null,readonly position:number){}
  expect(message:string):CString{
    if(!this.value)throw Error(message+": nul byte found in provided data at position: "+this.position);
    return this.value;
  }
}
export class CString{
  private constructor(private readonly data:Uint8Array){}
  static new(bytes:Uint8Array){
    const i=bytes.indexOf(0);
    if(i>=0)return new CheckedCString(null,i);
    const data=new Uint8Array(bytes.length+1);
    data.set(bytes);
    return new CheckedCString(new CString(data),-1);
  }
  as_ptr(){return this.data;}
  as_bytes(){return this.data.subarray(0,-1);}
}
export type AsRef<T>=T|{as_ref():T};
const encoder=new TextEncoder();
export const AsRef={
  as_ref(value:AsRef<string>):Uint8Array{
    const text=typeof value==="string"?value:value.as_ref();
    return TextEncoder.prototype.encode.call(encoder,text);
  }
};

export type CStrPtr=Uint8Array;
export class CStr{
  private constructor(private readonly bytes:Uint8Array){}
  static from_ptr(bytes:CStrPtr){
    const end=Uint8Array.prototype.indexOf.call(bytes,0);
    if(end<0)throw RangeError("unterminated C string");
    return new CStr(new Uint8Array(bytes.buffer,bytes.byteOffset,end));
  }
  to_str(){return String.from_utf8(this.bytes);}
  to_bytes(){return new ByteSlice(this.bytes);}
  to_string_lossy(){return TextDecoder.prototype.decode.call(lossy,this.bytes);}
}

// A pop transfers ownership. Dropping the remaining vector visits live
// elements in storage order even if one of their destructors fails.
export class DropVec<T extends Disposable>{
  readonly #values:T[]=[];
  static default<T extends Disposable>(){return new DropVec<T>();}
  push(value:T){this.#values.push(value);}
  pop(){return this.#values.pop();}
  [Symbol.dispose](){
    let error:unknown,failed=false;
    for(const value of this.#values){
      try{value[Symbol.dispose]();}catch(e){error=e;failed=true;}
    }
    this.#values.length=0;
    if(failed)throw error;
  }
}

export function trim_matches(value:string,chars:readonly string[]){
  let start=0,end=value.length;
  while(start<end){
    const cp=value.codePointAt(start)!;
    if(!chars.includes(globalThis.String.fromCodePoint(cp)))break;
    start+=cp>0xffff?2:1;
  }
  while(end>start){
    const last=value.charCodeAt(end-1);
    const n=last>=0xdc00&&last<=0xdfff?2:1;
    if(!chars.includes(value.slice(end-n,end)))break;
    end-=n;
  }
  return value.slice(start,end);
}

const lossy=new TextDecoder("utf-8",{ignoreBOM:true});
export class ByteSlice<T extends number=number>{
  constructor(private readonly data:Uint8Array){}
  as_ptr(){return this.data;}
  len(){return this.data.length;}
  starts_with(prefix:readonly T[]){
    if(prefix.length>this.data.length)return false;
    for(let i=0;i<prefix.length;i++)if(this.data[i]!==prefix[i])return false;
    return true;
  }
}

export type Box<T>=T;
// Ownership passes through typed JS references instead of C addresses.
// A callee can only hand back a live value of the specified payload type.
export const Box={
  new<T>(value:T):Box<T>{return value;},
  into_raw<T>(value:Box<T>):T{return value;},
  from_raw<T>(value:T):Box<T>{return value;},
};
export type FnMut<A,R>=(value:A)=>R;
export type c_void<T>=T;
export namespace io {
  export type Result<T>=import("./std-ffi").Result<T,Error>;
  export class Error {
    constructor(readonly message:string){}
    toString(){return this.message;}
    static other(message:string){return new Error(message);}
  }
}
export function eprintln(pattern:string,error:io.Error){
  console.error(pattern.replace("{}",()=>error.message));
}

export class Mut<T>{constructor(public value:T){}}
export function ok<T,E>(result:Result<T,E>):Option<T>{
  return result.ok?result.value:None;
}
export function expect<T>(value:Option<T>,message:string):T{
  if(value===null)throw Error(message);
  return value;
}
export function unwrap<T>(value:Option<T>):T{
  return expect(value,"called `Option::unwrap()` on a `None` value");
}

// Checked Rust indexing also for buffers whose written length came from an out parameter.
export function at(data:Uint32Array,i:number){
  const n=data[i];
  if(n===undefined)throw RangeError("index out of bounds");
  return n;
}
export {Offset32,i64,i32,MemFlagsData,ScalarEntries} from "./clif-offset";

// Tuple and scalar Options retain separate unwrapping types in Native Bun.
export function unwrapRef<T extends object>(value:Option<T>):T{
  if(value===null)throw Error("called `Option::unwrap()` on a `None` value");
  return value;
}
