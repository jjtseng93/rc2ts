import {DiskTable} from "./odht-layout";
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
  function lookup<C extends Codec>(config:C,table:DiskTable,key:C["Key"]):C["Value"]|undefined{
    const bytes=config.encode_key(key);
    const n=table.get(config.H.hash(bytes),Little64.from_le_bytes(bytes));
    return n===undefined?undefined:config.decode_value(new Little32(n).to_le_bytes());
  }
  export class HashTableOwned<C extends Codec>{
    constructor(readonly config:C,private table=DiskTable.empty()){}
    static from_raw_bytes_unchecked<C extends Codec>(config:C,bytes:Uint8Array){
      return new HashTableOwned(config,new DiskTable(new Uint8Array(bytes)));
    }
    raw_bytes(){return this.table.bytes;}
    get(key:C["Key"]){return lookup(this.config,this.table,key);}
    insert(key:C["Key"],value:C["Value"]):C["Value"]|undefined{
      this.table=this.table.growIfFull();
      const bytes=this.config.encode_key(key),v=this.config.encode_value(value);
      const n=this.table.insert(this.config.H.hash(bytes),Little64.from_le_bytes(bytes),Little32.from_le_bytes(v));
      return n===undefined?undefined:this.config.decode_value(new Little32(n).to_le_bytes());
    }
  }
  // Bind an imported Rust type alias to its original codec. No persistent
  // table is allocated until the associated constructor is called.
  export function owned<C extends Codec>(config:C){
    return {from_raw_bytes_unchecked(bytes:Uint8Array){
      return HashTableOwned.from_raw_bytes_unchecked(config,bytes);
    }};
  }
  interface Borrowed{borrow():Uint8Array}
  export class HashTable<C extends Codec,D extends Borrowed>{
    private readonly table:DiskTable;
    private constructor(readonly config:C,readonly owner:D){
      this.table=new DiskTable(owner.borrow());
    }
    static from_raw_bytes<C extends Codec,D extends Borrowed>(config:C,bytes:D){
      try{return new Decoded(new HashTable(config,bytes),"");}
      catch(e){return new Decoded<HashTable<C,D>>(null,String(e));}
    }
    get(key:C["Key"]){return lookup(this.config,this.table,key)??null;}
  }
  class Decoded<T>{
    constructor(private value:T|null,private error:string){}
    unwrap_or_else(f:(error:string)=>never):T{
      return this.value===null?f(this.error):this.value;
    }
  }
}
