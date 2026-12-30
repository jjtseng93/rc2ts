// Borrowed byte slices keep UTF-8 offsets through the entire scan. Decoding
// happens only at a Rust from_utf8 boundary, never while advancing one byte.
import {from_utf8} from "./std-utf8";
export {unwrapOption} from "./std-checked";
export type {u16} from "./compat";

export function is_ascii_whitespace(byte:number){
  return byte===9||byte===10||byte===12||byte===13||byte===32;
}
function trim(text:string){return text.replace(/^\p{White_Space}+|\p{White_Space}+$/gu,"");}
function trim_end(text:string){return text.replace(/\p{White_Space}+$/u,"");}
function ends_with_whitespace(text:string){return /\p{White_Space}$/u.test(text);}
function starts_with_whitespace(text:string){return /^\p{White_Space}/u.test(text);}
function parse_u16(text:string){
  if(!/^\+?[0-9]+$/u.test(text))return null;
  const n=Number(text);
  return n<=0xffff?n:null;
}
export function as_bytes(text:string){return new Bytes(new Uint8Array(Buffer.from(text)));}
export class Bytes {
  readonly #data:Uint8Array;
  readonly #offset:number;
  readonly #len:number;
  constructor(data:Uint8Array,start=0,end=Number(data.length)){
    this.#data=data;this.#offset=start;this.#len=end-start;
  }
  is_empty(){return this.#len===0;}
  len(){return this.#len;}
  get(i:number){return i<0||i>=this.#len?null:this.#data[this.#offset+i];}
  at(i:number){
    if(i<0||i>=this.#len)throw RangeError("byte index out of range");
    return this.#data[this.#offset+i];
  }
  slice(start:number,end=this.#len){
    if(start<0||end<start||end>this.#len)throw RangeError("invalid byte slice");
    return new Bytes(this.#data,this.#offset+start,this.#offset+end);
  }
  extend(bytes:Bytes){
    const data=new Uint8Array(this.len()+bytes.len());
    for(let i=0;i<this.len();i++)data[i]=this.at(i);
    for(let i=0;i<bytes.len();i++)data[this.len()+i]=bytes.at(i);
    return new Bytes(data);
  }
  split_at(i:number):[Bytes,Bytes]{return [this.slice(0,i),this.slice(i)];}
  starts_with(prefix:Bytes){
    if(this.len()<prefix.len())return false;
    for(let i=0;i<prefix.len();i++)if(this.at(i)!==prefix.at(i))return false;
    return true;
  }
  eq(other:Bytes){return this.len()===other.len()&&this.starts_with(other);}
  position(byte:number,limit=this.len()){
    for(let i=0;i<this.len()&&i<limit;i++)if(this.at(i)===byte)return i;
    return null;
  }
  iter(){return new ByteIter(this);}
  trim_ascii_start(){return this.slice(this.iter().take_while(is_ascii_whitespace).count());}
  utf8(){
    const view=Uint8Array.prototype.subarray.call(this.#data,this.#offset,this.#offset+this.#len);
    const result=from_utf8(new Uint8Array(view));
    return result.ok?new TextResult(result.value,""):new TextResult(null,result.error.to_string());
  }
  split(byte:number){return new Split(this,byte);}
}
class Split {
  private offset=0;
  constructor(private readonly bytes:Bytes,private readonly byte:number){}
  next():Bytes|null{
    if(this.offset>this.bytes.len())return null;
    const rest=this.bytes.slice(this.offset),n=rest.position(this.byte)??rest.len();
    this.offset+=n+1;
    return rest.slice(0,n);
  }
}
export {quoted} from "./host-numbers";


// Keep nested iteration and queue swaps in ordinary Rust Vec operations.
export class TextVec {
  #items:string[]=[];
  static new(){return new TextVec();}
  len(){return this.#items.length;}
  clear(){this.#items.length=0;}
  push(value:string){this.#items.push(value);}
  pop(){return this.#items.pop();}
  extend(items:readonly string[]){for(const x of items)this.push(x);}
  swap(other:TextVec){
    const old=this.#items;
    this.#items=other.#items;other.#items=old;
  }
  get(i:number){
    if(i<0||i>=this.len())throw RangeError("invalid index");
    return this.#items.at(i)!;
  }
  set(i:number,value:string){
    if(i<0||i>=this.len())throw RangeError("invalid index");
    Array.prototype.splice.call(this.#items,i,1,value);
  }
  iter():readonly string[]{const items:string[]=[];for(let i=0;i<this.len();i++)items.push(this.get(i));return items;}
  retain(test:(s:string)=>boolean){
    let n=0;
    for(let i=0;i<this.len();i++)if(test(this.get(i)))this.set(n++,this.get(i));
    while(this.len()>n)this.pop();
  }
}

class Size{
  constructor(private n:number){}
  saturating_sub(n:number){return Math.max(0,this.n-n);}
  count(){return this.n;}
}
class Position{
  constructor(readonly value:number|null){}
  map_or<T>(other:T,f:(pos:number)=>T):T{return this.value===null?other:f(this.value);}
  unwrap_or(n:number){return new Size(this.value??n);}
}
class ByteIter{
  private end:number;
  private reverse=false;
  constructor(private bytes:Bytes){this.end=bytes.len();}
  take(n:number){this.end=Math.min(n,this.end);return this;}
  rev(){this.reverse=!this.reverse;return this;}
  private at(i:number){return this.bytes.at(this.reverse?this.end-i-1:i);}
  position(p:(ch:number)=>boolean){
    for(let i=0;i<this.end;i++)if(p(this.at(i)))return new Position(i);
    return new Position(null);
  }
  take_while(p:(ch:number)=>boolean){
    let i=0;
    while(i<this.end&&p(this.at(i)))i++;
    return new Size(i);
  }
  all(p:(ch:number)=>boolean){
    for(let i=0;i<this.end;i++)if(!p(this.at(i)))return false;
    return true;
  }
}
class TextResult{
  constructor(private value:string|null,private error:string){}
  unwrap(){
    if(this.value===null)throw Error(this.error);
    return this.value;
  }
  ok(){return this.value;}
}
export type ByteStr=string;
export const ByteStr={
  from_utf8(bytes:Bytes){return bytes.utf8();},
  bytes(text:string){return as_bytes(text).iter();},
  trim,trim_end,parse_u16,ends_with_whitespace,starts_with_whitespace,
  trim_matches(text:string,ch:string){
    let start=0,end=text.length;
    while(start<end&&text[start]===ch)start++;
    while(start<end&&text[end-1]===ch)end--;
    return text.slice(start,end);
  },
  split(text:string,pat:string){
    if(!pat)throw Error("nonempty separator required");
    const list:string[]=[];
    for(let offset=0;;){
      const pos=text.indexOf(pat,offset);
      if(pos<0){list.push(text.slice(offset));return list;}
      list.push(text.slice(offset,pos));offset=pos+pat.length;
    }
  }
};
class Range{
  constructor(private start:number,private end:number){}
  *filter(test:(i:number)=>boolean){
    for(let i=this.start;i<this.end;i++)if(test(i))yield i;
  }
}
export function range(start:number,end:number){return new Range(start,end);}
export const mem={swap(left:TextVec,right:TextVec){left.swap(right);}};
export function matches<T extends string|number>(value:T,...patterns:T[]){
  for(const pat of patterns)if(typeof value==="number" ? typeof pat==="number" && value===pat : typeof pat==="string" && value===pat)return true;
  return false;
}
