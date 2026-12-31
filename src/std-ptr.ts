// A pointer is relative to one byte view. Its index may be one past the
// end; reading and writing there are both invalid. Addition returns a new
// pointer so copies keep their original position and alias the same data.
import type {u8,usize} from "./std-c";
export type {u8,usize};

export class Pmut<T extends u8>{
  readonly #bytes:Uint8Array;
  readonly #index:usize;
  constructor(bytes:Uint8Array,index:usize=0){
    if(!(bytes instanceof Uint8Array)||!Number.isSafeInteger(index)||index<0||index>bytes.length)
      throw RangeError("invalid byte pointer");
    this.#bytes=bytes;
    this.#index=index;
  }
  get i():usize{return this.#index;}
  add(n:usize):Pmut<T>{
    if(!Number.isSafeInteger(n)||n<0||n>this.#bytes.length-this.#index)
      throw RangeError("invalid pointer offset");
    return new Pmut<T>(this.#bytes,this.#index+n);
  }
  get v():u8{
    if(this.#index>=this.#bytes.length)throw RangeError("read past allocation");
    return this.#bytes[this.#index];
  }
  set v(byte:T){
    if(!Number.isInteger(byte)||byte<0||byte>255)throw RangeError("invalid byte");
    if(this.#index>=this.#bytes.length)throw RangeError("write past allocation");
    this.#bytes[this.#index]=byte;
  }
}
