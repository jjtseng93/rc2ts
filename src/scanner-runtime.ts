// UTF-8 locations of scalars in an ordinary (non-raw) Rust string.
// This projection is only for consumers matching Ok(c) and a wildcard
// on errors. Warnings take the error arm too, as in unescape_str.
import {decodeRustString} from "./unescape";
import {quoted} from "./host-numbers";
import {InputChar,type Range} from "./parse-format";
export {type Range,type usize,type bool,type str,type char,type Vec,type u16,type Option,
  slice,same,InputChar,rustc_lexer} from "./parse-format";

class TextCursor{
  offset=0;
  byte=0;
  constructor(private readonly input:string){}
  peek(){
    const cp=this.input.codePointAt(this.offset);
    return cp===undefined?null:String.fromCodePoint(cp);
  }
  next(){
    const c=this.peek();
    if(c!==null){
      this.offset+=c.length;
      this.byte+=Buffer.byteLength(c);
    }
    return c;
  }
  as_str(){return this.input.slice(this.offset);}
}
export function chars(text:string){return new TextCursor(text);}
export function escape_debug(c:string){
  if(c==="'")return "\\'";
  return quoted(c).slice(1,-1);
}
function continuation(input:TextCursor,start:number,send:(span:Range<number>,c:string|null)=>void){
  const begin=input.offset;
  let newline=false;
  for(;;){
    const c=input.peek();
    if(c!=="\n"&&c!==" "&&c!=="\r"&&c!=="\t")break;
    if(c==="\n")newline=true;
    input.next();
  }
  if(input.offset>begin&&newline)send({start,end:input.byte},null);
  const next=input.peek();
  if(next&&/\p{White_Space}/u.test(next))send({start,end:input.byte+Buffer.byteLength(next)},null);
}
function escape(input:TextCursor,text:string,at:number,code:string|null){
  if(code==="x"){
    if(/[a-fA-F0-9]/.test(input.next()??""))input.next();
  }else if(code==="u"&&input.next()==="{"){
    if(/[a-fA-F0-9]/.test(input.next()??"")){
      while(/[a-fA-F0-9_]/.test(input.next()??"")){}
    }
  }
  try{return decodeRustString(text.slice(at,input.offset));}
  catch(error){
    if(error instanceof SyntaxError)return null;
    throw error;
  }
}
export function unescape_str(text:string,send:(span:Range<number>,c:string|null)=>void){
  const input=chars(text);
  while(input.offset<text.length){
    const start=input.byte,at=input.offset,ch=input.next();
    if(ch==="\\"){
      const code=input.next();
      if(code==="\n"){continuation(input,start,send);continue;}
      const result=escape(input,text,at,code);
      send({start,end:input.byte},result);
    }else send({start,end:input.byte},ch==='"'||ch==="\r"?null:ch);
  }
}

export class EscapedChar{
  constructor(readonly r:Range<number>,readonly ch:string){}
}
export function to_digit(c:string){
  const n=c.charCodeAt(0)-48;
  return n>=0&&n<=9?n:null;
}
export function copy_range(r:Range<number>){return {start:r.start,end:r.end};}
export function labelled(span:Range<number>|null,label:string):[string,Range<number>]|null{
  return span===null?null:[label,copy_range(span)];
}
export function all_bytes(input:Uint8Array,start:number,stop:number,byte:number){
  for(let i=start;i<stop;i++)if(input[i]!==byte)return false;
  return true;
}
export function clone_char(item:InputChar|null){
  return item===null?null:new InputChar(copy_range(item.r),item.idx,item.ch);
}
export class EscapeResult{
  constructor(public range:Range<number>,public res:string|null){}
}
export function unescape_chars(text:string){
  const out:EscapeResult[]=[];
  unescape_str(text,(range,res)=>out.push(new EscapeResult(range,res)));
  return out;
}
export function rng(start:number,end:number){return {start,end};}
export class EscapedList{
  items = new Map<number, EscapedChar>();
  get size(){return this.items.size;}
  get(i:number){
    const value=this.items.get(i);
    if(!(value instanceof EscapedChar))throw RangeError("invalid escaped character index");
    return value;
  }
  push(r:Range<number>,ch:string){this.items.set(this.size,new EscapedChar(r,ch));}
  last(){return this.items.get(this.size-1);}
}
export function len(s:string){return Number(Buffer.byteLength(s));}
export function triple<A,B,C>(a:A,b:B,c:C){return {a,b,c};}
export {None,Some} from "./std-checked";
export function empty(){return new EscapedList();}

// Iterator::by_ref borrows the same cursor. collect() only evaluates
// until the first None, even for iterators that can be resumed later.
export abstract class Iterator<T extends {}>{
  abstract next():T|null;
  by_ref(){return this;}
  collect():T[]{
    const items:T[]=[];
    for(;;){
      const item=this.next();
      if(item===null)return items;
      items.push(item);
    }
  }
}
