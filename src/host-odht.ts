// Fixed-size little-endian codecs. u8<N> is the byte-array shape [u8; N].
export class u8<N extends 4|8>{
  readonly bytes:Uint8Array;
  readonly view:DataView;
  constructor(readonly length:N){
    this.bytes=new Uint8Array(length);
    this.view=new DataView(this.bytes.buffer);
  }
}
export class Little64{
  constructor(readonly value:bigint){}
  to_le_bytes(){
    if(typeof this.value!=="bigint"||this.value<0n||this.value>0xffff_ffff_ffff_ffffn)throw RangeError("expected u64");
    const b=new u8(8);
    b.view.setBigUint64(0,this.value,true);
    return b;
  }
  static from_le_bytes(b:u8<8>){
    if(b.view.byteLength!==8)throw RangeError("expected eight bytes");
    return b.view.getBigUint64(0,true);
  }
}
export class Little32{
  constructor(readonly value:number){}
  to_le_bytes(){
    if(!Number.isInteger(this.value)||this.value<0||this.value>0xffff_ffff)throw RangeError("expected u32");
    const b=new u8(4);
    b.view.setUint32(0,this.value,true);
    return b;
  }
  static from_le_bytes(b:u8<4>){
    if(b.view.byteLength!==4)throw RangeError("expected four bytes");
    return b.view.getUint32(0,true);
  }
}

export namespace odht {
  export class UnHashFn{
    static hash(key:u8<8>){return key.view.getUint32(key.length-4,true);}
  }
  // Only unit configurations derive these operations. There is no payload
  // to clone and all codec methods live on the prototype.
  export abstract class Config{
    static default<T extends Config>(this:new()=>T){return new this();}
    clone(){return this;}
  }
  interface Codec extends Config {
    readonly H:typeof UnHashFn;
    readonly Key:unknown;
    readonly Value:unknown;
    encode_key(k:this["Key"]):u8<8>;
    encode_value(v:this["Value"]):u8<4>;
    decode_key(k:u8<8>):this["Key"];
    decode_value(v:u8<4>):this["Value"];
  }
  // Only logical lookup/insertion. The on-disk table layout is not
  // observable through these operations; no raw_bytes API is exposed.
  export class HashTableOwned<C extends Codec>{
    private buckets=new Map<number,Map<bigint,u8<4>>>();
    constructor(readonly config:C){}
    get(key:C["Key"]):C["Value"]|undefined{
      const bytes=this.config.encode_key(key);
      const bucket=this.buckets.get(this.config.H.hash(bytes));
      const v=bucket?.get(Little64.from_le_bytes(bytes));
      return v===undefined?undefined:this.config.decode_value(v);
    }
    insert(key:C["Key"],value:C["Value"]):C["Value"]|undefined{
      const bytes=this.config.encode_key(key),v=this.config.encode_value(value);
      const id=this.config.H.hash(bytes),k=Little64.from_le_bytes(bytes);
      let bucket=this.buckets.get(id);
      if(!bucket)this.buckets.set(id,bucket=new Map());
      const previous=bucket.get(k);
      bucket.set(k,v);
      return previous===undefined?undefined:this.config.decode_value(previous);
    }
  }
}
