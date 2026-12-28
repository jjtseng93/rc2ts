import {Bytes} from "./host-byte-ptr";
export type Writer=(out:Bytes,value:bigint)=>bigint;
export type Reader<D>=(decoder:D)=>bigint;

// A borrowed pointer into the spare capacity, used for bounded in-place
// writes. Initializing memory does not commit the length of the vector.
class SpareBytes{
  constructor(private data:Uint8Array,private offset:number){}
  add(n:bigint){
    if(typeof n!=="bigint"||n<0n||n>BigInt(this.data.length-this.offset))throw RangeError("byte pointer offset");
    return new SpareBytes(this.data,this.offset+Number(n));
  }
  zero(n:bigint){
    const end=this.add(n).offset;
    this.data.fill(0,this.offset,end);
    return new Bytes(this.data,this.offset,end);
  }
}

// Vec<u8> takes copies when extending from slices. Keep the used length
// separate from capacity, including for a zero-length initial allocation.
export class ByteVec{
  #data=new Uint8Array(0);
  #len=0;
  len(){return BigInt(this.#len);}
  bytes(){return new Bytes(this.#data,0,this.#len);}
  as_mut_ptr(){return new SpareBytes(this.#data,0);}
  reserve(extra:bigint){
    if(typeof extra!=="bigint"||extra<0n||extra>BigInt(Number.MAX_SAFE_INTEGER-this.#len))throw RangeError("invalid capacity");
    this.grow(Number(extra));
  }
  set_len(len:bigint){
    if(typeof len!=="bigint"||len<0n||len>BigInt(this.#data.length))throw RangeError("length exceeds capacity");
    this.#len=Number(len);
  }
  extend_from_slice(src:Bytes){this.extend(src);}
  private grow(n:number){
    if(this.#len+n>this.#data.length){
      const data=new Uint8Array(Math.max(this.#len+n,this.#data.length*2));
      data.set(this.#data);
      this.#data=data;
    }
  }
  extend(src:Bytes,len?:bigint){
    const n=len===undefined?src.end-src.start:Number(len);
    if(n<0||n>src.end-src.start)throw RangeError("slice out of bounds");
    this.grow(n);
    this.#data.set(src.data.subarray(src.start,src.start+n),this.#len);
    this.#len+=n;
  }
}
