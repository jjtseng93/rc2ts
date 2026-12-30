import {$decodeUTF8} from "./std-file-bytes";
import type {Result} from "./compat";

// Leave the BOM in the text. Valid input, including astral code points,
// goes through the native decoder. Only malformed input needs a scan to
// recover Rust's byte position and maximal malformed subsequence length.
export class Utf8Error {
  constructor(private valid:number,private length:number|null){}
  valid_up_to(){return this.valid;}
  error_len(){return this.length;}
  to_string(){
    return this.length===null?"incomplete utf-8 byte sequence from index "+this.valid:
      "invalid utf-8 sequence of "+this.length+" bytes from index "+this.valid;
  }
  toString(){return this.to_string();}
}
export function malformed(bytes:Uint8Array):Utf8Error{
  for(let i=0;i<bytes.length;){
    const lead=bytes[i];
    if(lead<0x80){i++;continue;}
    if(lead<0xc2||lead>0xf4)return new Utf8Error(i,1);
    const n=lead<=0xdf?2:lead<=0xef?3:4;
    for(let offset=1;offset<n;offset++){
      if(i+offset===bytes.length)return new Utf8Error(i,null);
      const byte=bytes[i+offset];
      if(byte<0x80||byte>0xbf||offset===1&&(
        lead===0xe0&&byte<0xa0||lead===0xed&&byte>=0xa0||
        lead===0xf0&&byte<0x90||lead===0xf4&&byte>=0x90))
        return new Utf8Error(i,offset);
    }
    i+=n;
  }
  throw TypeError("decoder rejected valid UTF-8");
}
export function from_utf8(input:Uint8Array):Result<string,Utf8Error>{
  try{return {ok:true,value:$decodeUTF8(input)};}
  catch(error){
    if(!(error instanceof TypeError))throw error;
    return {ok:false,error:malformed(input)};
  }
}
export function as_u8(value:bigint){return Number(BigInt.asUintN(8,value));}

// A mapped iterator collecting Option<Vec<u8>> terminates at the first
// missing element. Zero is a valid byte and must never be mistaken for None.
class ByteMap<T>{
  constructor(private items:readonly T[],private fn:(item:T)=>number|null){}
  collect(){
    const bytes=new Uint8Array(this.items.length);
    for(let i=0;i<this.items.length;i++){
      const b=this.fn(this.items[i]);
      if(b===null)return null;
      bytes[i]=b;
    }
    return bytes;
  }
}
export class ByteInputs<T>{
  constructor(private items:readonly T[]){}
  iter(){return this;}
  map(fn:(item:T)=>number|null){return new ByteMap(this.items,fn);}
}

// Lexicographic UTF-8 order equals scalar-value order. JavaScript's
// default sort compares UTF-16 code units instead, which puts astral
// characters before scalars in U+E000..U+FFFF.
export function cmp_str(a:string,b:string){
  let i=0;
  while(i<a.length&&i<b.length){
    const x=a.codePointAt(i)!,y=b.codePointAt(i)!;
    if(x!==y)return x<y?-1:1;
    i+=x>0xffff?2:1;
  }
  return a.length===b.length?0:a.length<b.length?-1:1;
}
