// A slot models a byte range and its field offset. Rust's alignment controls
// record size and relative offsets. Never expose an absolute address for
// the JS backing allocation, which need not satisfy a Rust repr(align).
import {Integer} from "./host-arithmetic";
import {i128} from "./host-words";

export type Make=(value:i128)=>Slot;
export type Op=(x:Slot,rhs:i128)=>i128;
const order=new ArrayBuffer(2);
new Uint16Array(order)[0]=1;
const little=new DataView(order).getUint8(0)===1;
export class Slot{
  private constructor(readonly data:Uint8Array<ArrayBuffer>,readonly offset:number,readonly alignment:number){}
  get value(){return this.read_unaligned();}
  read_unaligned(){
    const view=new DataView(this.data.buffer,this.data.byteOffset+this.offset,16);
    const lo=view.getBigUint64(little?0:8,little);
    const hi=view.getBigInt64(little?8:0,little);
    return new Integer(i128,hi<<64n|lo);
  }
  as_ptr(){return this;}
  add(n:number){
    if(!Number.isSafeInteger(n)||n<0||n>this.data.length-this.offset)throw RangeError("offset outside allocation");
    return new Slot(this.data,this.offset+n,1);
  }
  cast(word:typeof i128){
    if(word!==i128)throw TypeError("only an i128 read is supported");
    return this;
  }
  from_ne_bytes(){
    if(this.data.length-this.offset!==16)throw RangeError("expected 16 bytes");
    return this.read_unaligned();
  }
  private store(n:i128){
    i128.check(n);
    const view=new DataView(this.data.buffer,this.data.byteOffset+this.offset,16);
    view.setBigUint64(little?0:8,n,little);
    view.setBigInt64(little?8:0,n>>64n,little);
    return this;
  }
  static to_ne_bytes(value:i128){return Slot.zero(16).store(value);}
  static zero(length:number){return new Slot(new Uint8Array(length),0,1);}
  slice(n:number){return this.add(n);}
  copy_from_slice(src:Slot){
    if(this.data.length-this.offset!==src.data.length-src.offset)throw RangeError("wrong source length");
    for(let i=0;i<src.data.length-src.offset;i++)this.data[this.offset+i]=src.data[src.offset+i];
  }
  static packed(size:number,offset:number){
    if(size!==offset+16||offset!==1)throw RangeError("expected byte prefix");
    return (pad:number,value:i128)=>{
      if(!Number.isInteger(pad)||pad<0||pad>255)throw RangeError("invalid byte");
      const data=new Uint8Array(size);
      data[0]=pad;
      return new Slot(data,offset,1).store(value);
    };
  }
  static aligned(align:number){
    if(!Number.isInteger(align)||align<16||align>65536||(align&(align-1)))throw RangeError("invalid alignment");
    return (value:i128)=>new Slot(new Uint8Array(align),0,align).store(value);
  }
}
