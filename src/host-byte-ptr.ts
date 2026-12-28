// Native byte views keep allocation identity when a borrowed subslice
// starts at a non-zero offset. The pointer one past the end is valid but
// cannot be read.
export type PhantomData<T>={readonly marker?:T};
export const PhantomData={};
export class ConstPtr<T extends bigint>{
  readonly #bytes:Uint8Array;
  readonly #offset:number;
  constructor(data:Uint8Array,position:number){this.#bytes=data;this.#offset=Number(position);}
  data(){return this.#bytes;}
  position(){return this.#offset;}
  eq(other:ConstPtr<T>){if(!(other instanceof ConstPtr))return false;return this.#bytes===other.#bytes&&this.#offset===other.#offset;}
  read(){
    if(this.#offset>=this.#bytes.length)throw RangeError("read past end");
    return BigInt(this.#bytes[this.#offset]);
  }
  add(n:bigint){
    if(n<0n||n>BigInt(this.#bytes.length-this.#offset))throw RangeError("out of bounds");
    return new ConstPtr<T>(this.#bytes,this.#offset+Number(n));
  }
  offset_from_unsigned(other:ConstPtr<T>){
    if(!(other instanceof ConstPtr)||this.#bytes!==other.#bytes||this.#offset<other.#offset)throw RangeError("invalid pointer pair");
    return BigInt(this.#offset-other.#offset);
  }
}
class WriteSlot{
  readonly #bytes:Uint8Array;
  readonly #offset:number;
  constructor(data:Uint8Array,offset:number){this.#bytes=data;this.#offset=Number(offset);}
  set(value:bigint){this.#bytes[this.#offset]=Number(BigInt.asUintN(8,value));}
}
export class Bytes{
  readonly #bytes:Uint8Array;
  readonly #start:number;
  readonly #end:number;
  constructor(data:Uint8Array,start=0,end=Number(data.length)){
    this.#bytes=data;this.#start=Number(start);this.#end=Number(end);
    if(start<0||end<start||end>data.length)throw RangeError("invalid byte range");
  }
  get data(){return this.#bytes;}
  get start(){return this.#start;}
  get end(){return this.#end;}
  exact(len:bigint){
    if(len!==BigInt(this.#end-this.#start))throw RangeError("wrong fixed array length");
  }
  static array(data:readonly number[]){return new Bytes(new Uint8Array(data));}
  static zero(len:bigint){return new Bytes(new Uint8Array(Number(len)));}
  static from(text:string){return new Bytes(new Uint8Array(Buffer.from(text,"latin1")));}
  static from_raw_parts(p:ConstPtr<bigint>,len:bigint){
    return new Bytes(p.data(),p.position(),p.add(len).position());
  }
  len(){return BigInt(this.#end-this.#start);}
  byte(i:number){
    if(!Number.isSafeInteger(i)||i<0||i>=this.#end-this.#start)throw RangeError("invalid byte index");
    return BigInt(this.#bytes[this.#start+Number(i)]);
  }
  slice(n:bigint,end=this.len()){
    if(n<0n||end<n||end>this.len())throw RangeError("invalid subslice");
    return new Bytes(this.#bytes,this.#start+Number(n),this.#start+Number(end));
  }
  strip_suffix(suffix:Bytes){
    const n=suffix.#end-suffix.#start;
    if(n>this.#end-this.#start)return null;
    for(let i=0;i<n;i++)if(this.#bytes[this.#end-n+i]!==suffix.#bytes[suffix.#start+i])return null;
    return new Bytes(this.#bytes,this.#start,this.#end-n);
  }
  as_ptr(){return new ConstPtr<bigint>(this.#bytes,this.#start);}
  as_ptr_range(){return {start:this.as_ptr(),end:new ConstPtr<bigint>(this.#bytes,this.#end)};}
  try_into(){return new FixedArray(new Bytes(new Uint8Array(this.#bytes.subarray(this.#start,this.#end))));}
  try_into_mut(){return new FixedArray(this);}
  set(data:readonly number[]){
    this.exact(BigInt(data.length));
    this.#bytes.set(data,this.#start);
  }
  get_unchecked_mut(i:bigint){
    if(i<0n||i>=BigInt(this.#end-this.#start))throw RangeError("write past end");
    return new WriteSlot(this.#bytes,this.#start+Number(i));
  }
}
class FixedArray{
  constructor(private bytes:Bytes){}
  unwrap(){return this.bytes;}
}
export function size_of(T:{readonly BITS:number}){return BigInt(T.BITS/8);}
export function div_ceil(a:bigint,b:bigint){return (a+b-1n)/b;}
export type Writers=Record<string,(out:Bytes,value:bigint)=>bigint>;
export type Readers<D>=Record<string,(decoder:D)=>bigint>;
