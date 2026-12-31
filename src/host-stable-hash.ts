// rustc-stable-hash 0.1.2, StableSipHasher128. The input consists of the
// native write_* data already chosen by the translated StableHash impls.
// Keep all 64-bit lanes as bigint on both supported host architectures.
export type usize=number;
export type StableHashCtxt=object;
export class str{
  constructor(readonly value:string){}
  as_bytes(){return new Uint8Array(Buffer.from(this.value));}
}

const mask=0xffffffffffffffffn;
function rot(x:bigint,n:bigint){return ((x<<n)&mask)|(x>>(64n-n));}
export interface FromStableHash<T>{from(hash:[bigint,bigint]):T}

export class StableHasher{
  private a:bigint;
  private b:bigint;
  private c:bigint;
  private d:bigint;
  private pending=0n;
  private used=0;
  private count=0;
  private finished=false;
  private constructor(k0:bigint,k1:bigint){
    if(k0<0n||k1<0n||k0>mask||k1>mask)throw RangeError("invalid u64 key");
    this.a=k0^0x736f6d6570736575n;
    this.b=k1^0x646f72616e646f6dn^0xeen;
    this.c=k0^0x6c7967656e657261n;
    this.d=k1^0x7465646279746573n;
  }
  static new(){return new StableHasher(0n,0n);}
  static default(){return StableHasher.new();}
  static new_with_keys(k0:bigint,k1:bigint){return new StableHasher(k0,k1);}
  private round(){
    this.a=(this.a+this.b)&mask;
    this.c=(this.c+this.d)&mask;
    this.b=rot(this.b,13n)^this.a;
    this.d=rot(this.d,16n)^this.c;
    this.a=rot(this.a,32n);
    this.c=(this.c+this.b)&mask;
    this.a=(this.a+this.d)&mask;
    this.b=rot(this.b,17n)^this.c;
    this.d=rot(this.d,21n)^this.a;
    this.c=rot(this.c,32n);
  }
  private block(word:bigint){
    this.d^=word;
    this.round();
    this.a^=word;
  }
  private append(byte:bigint){
    this.pending|=byte<<BigInt(this.used*8);
    this.used++;
    if(this.used===8){this.block(this.pending);this.used=0;this.pending=0n;}
  }
  write_u64(value:bigint){hashInteger(this,value,64,false,false);}
  write_u8(value:number){hashInteger(this,value,8,false,false);}
  write_u16(value:number){hashInteger(this,value,16,false,false);}
  write_u32(value:number){hashInteger(this,value,32,false,false);}
  write_u128(value:bigint){hashInteger(this,value,128,false,false);}
  write_i8(value:number){hashInteger(this,value,8,true,false);}
  write_i16(value:number){hashInteger(this,value,16,true,false);}
  write_i32(value:number){hashInteger(this,value,32,true,false);}
  write_i64(value:bigint){hashInteger(this,value,64,true,false);}
  write_i128(value:bigint){hashInteger(this,value,128,true,false);}
  write_isize(value:number){hashInteger(this,value,64,true,true);}
  write_usize(value:usize){
    if(this.finished)throw Error("hasher already consumed");
    if(!Number.isSafeInteger(value)||value<0)throw RangeError("invalid length");
    let n=BigInt(value);
    this.count=(this.count+8)&255;
    if(!this.used){this.block(n);return;}
    for(let i=0;i<8;i++){this.append(n&255n);n>>=8n;}
  }
  write(input:Uint8Array){
    if(this.finished)throw Error("hasher already consumed");
    this.count=(this.count+input.length)&255;
    let i=0;
    while(this.used&&i<input.length)this.append(BigInt(input[i++]));
    const bytes=new DataView(input.buffer,input.byteOffset,input.byteLength);
    for(;i+8<=input.length;i+=8)this.block(bytes.getBigUint64(i,true));
    for(;i<input.length;i++)this.append(BigInt(input[i]));
  }
  private digest(){
    this.round();this.round();this.round();
    return this.a^this.b^this.c^this.d;
  }
  finish<T>(type:FromStableHash<T>):T{
    if(this.finished)throw Error("hasher already consumed");
    this.finished=true;
    this.block(this.pending|(BigInt(this.count)<<56n));
    this.c^=0xeen;
    const lo=this.digest();
    this.b^=0xddn;
    return type.from([lo,this.digest()]);
  }
}

// Hash for integer primitives calls the corresponding write_* method.
// rustc-stable-hash encodes isize using one byte for 0..255 (exclusive)
// and a marker followed by a little-endian 64-bit word otherwise.
export function hashInteger(state:StableHasher,value:bigint|number,bits:number,signed:boolean,compact:boolean){
  if(typeof value==="number"&&!Number.isSafeInteger(value))throw RangeError("invalid integer");
  let n=BigInt(value);
  if((signed?BigInt.asIntN(bits,n):BigInt.asUintN(bits,n))!==n)throw RangeError("integer out of range");
  if(compact){
    if(n>=0n&&n<255n){state.write(Uint8Array.of(Number(n)));return;}
    state.write(Uint8Array.of(255));
  }
  const bytes=new Uint8Array(bits>>>3);
  for(let i=0;i<bytes.length;i++){bytes[i]=Number(n&255n);n>>=8n;}
  state.write(bytes);
}
