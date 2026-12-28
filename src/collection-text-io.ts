// Host support for scalar iteration, Rust's escape_default, and text-only
// Write. The writer either consumes the entire UTF-8 text or throws an
// io.FailureIO. Deliberate panics and errors outside io retain their identity.
import {escape_default as scalar} from "./host-char-default";

export type Cow<L,T>=T extends string?T:Readonly<T>;
export type str=string;
export type char=string;
export function escape_default(s:string){
  let result="";
  for(const c of s)result+=scalar(c);
  return result;
}
class Scalar{
  constructor(readonly text:string){}
  is_ascii_alphabetic(){const n=this.text.charCodeAt(0);return n>=65&&n<=90||n>=97&&n<=122;}
  is_ascii_alphanumeric(){const n=this.text.charCodeAt(0);return n>=48&&n<=57||this.is_ascii_alphabetic();}
}
export class Chars{
  private offset=0;
  constructor(private value:string){}
  next(){
    const c=this.value.codePointAt(this.offset);
    if(c===undefined)return null;
    const text=String.fromCodePoint(c);
    this.offset+=text.length;
    return new Scalar(text);
  }
  all(test:(c:Scalar)=>boolean){for(let c=this.next();c;c=this.next())if(!test(c))return false;return true;}
}
export function chars(text:string){return new Chars(text);}
export class Result<T,E>{
  readonly ok:boolean;
  constructor(private item:T|null,readonly error?:E){this.ok=item!==null;}
  unwrap():T{if(this.item===null)throw Error("unwrapped Err");return this.item;}
}
export function Ok<T>(value:T){return new Result<T,never>(value);}
export function Err(){return new Result<never,void>(null);}
export namespace io {
  export class Result<T=void>{
    readonly ok:boolean;
    constructor(readonly error:Error|null){this.ok=error===null;}
    unwrap(){if(this.error!==null)throw this.error;}
  }
  export class FailureIO extends Error {}
  export function fail(error:unknown){
    if(!(error instanceof FailureIO))throw error;
    return new Result(error);
  }
}
export interface Write{write_all(text:string):void}
export class Vec<T extends string=string>{
  static new<T extends string=string>(){return new Vec<T>();}
  private items:string[]=[];
  is_empty(){return this.items.length===0;}
  push(text:T){this.items.push(text);}
  write_all(text:string){this.items.push(text);}
  clear(){this.items.length=0;}
  get str(){return this.items.join("");}
  join(sep:string){return this.items.join(sep);}
}
export function format(pattern:string,first:string,second?:string){
  let result="",i=0,j=0;
  while(i<pattern.length){
    const c=pattern[i++];
    if((c==="{"||c==="}")&&pattern[i]===c){i++;result+=c;}
    else if(c==="{"){
      const end=pattern.indexOf("}",i);
      if(end<0)throw Error("invalid format string");
      const value=j++===0?first:second;
      if(value===undefined)throw Error("missing argument");
      result+=value;i=end+1;
    }else result+=c;
  }
  return result;
}
const done=new io.Result(null);
export function write(w:Write,text:string,first?:string,second?:string){
  w.write_all(first===undefined?text:format(text,first,second));
  return done;
}
export function writeln(w:Write,text:string,first?:string){
  w.write_all((first===undefined?text:format(text,first))+"\n");
  return done;
}
