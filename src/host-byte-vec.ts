import {Bytes} from "./host-byte-ptr";
export type Writer=(out:Bytes,value:bigint)=>bigint;
export type Reader<D>=(decoder:D)=>bigint;

// Vec<u8> takes copies when extending from slices. Keep the used length
// separate from capacity, including for a zero-length initial allocation.
export class ByteVec{
  #data=new Uint8Array(0);
  #len=0;
  len(){return BigInt(this.#len);}
  bytes(){return new Bytes(this.#data,0,this.#len);}
  extend(src:Bytes,len?:bigint){
    const n=len===undefined?src.end-src.start:Number(len);
    if(n<0||n>src.end-src.start)throw RangeError("slice out of bounds");
    if(this.#len+n>this.#data.length){
      const data=new Uint8Array(Math.max(this.#len+n,this.#data.length*2));
      data.set(this.#data);
      this.#data=data;
    }
    this.#data.set(src.data.subarray(src.start,src.start+n),this.#len);
    this.#len+=n;
  }
}
