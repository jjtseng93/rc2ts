import {decodeRustString} from "./unescape";
export {type Span} from "./parse-compat";
export {LitKind,type MetaItemLit} from "../output/rustc_ast/src/ast.partial";
export * as ast from "./literal-ast";
export * as token from "./literal-token";
export type {u8,char,bool} from "./compat";
export type Result<T,E>=T;
export function Ok<T>(value:T){return value;}
export function Err(err:SyntaxError):never {throw err;}
export type LitError=SyntaxError;
export const LitError={
  InvalidIntSuffix(text:string,suffix:string){return SyntaxError("invalid integer suffix "+suffix+" for "+text);},
  InvalidFloatSuffix(suffix:string){return SyntaxError("invalid float suffix "+suffix);},
  NonDecimalFloat(base:number){return SyntaxError("unsupported base "+base+" for float literal");},
  IntTooLarge(base:number){return SyntaxError("integer literal is too large for u128 (base "+base+")");},
  InvalidSuffix(desc:string,suffix:string){
    return new SyntaxError("invalid "+desc+" suffix: "+suffix);
  }
}
export type Symbol=string;
export const Symbol={intern(buffer:BufferString|string){return typeof buffer==="string"?buffer:buffer.value;}};
export {BufferString as String};
class BufferString {
  value="";
  static with_capacity(_capacity:number){return new BufferString();}
  static new(){return new BufferString();}
  clear(){this.value="";}
  is_empty(){return this.value.length===0;}
  push(ch:string){this.value+=ch;}
  push_str(s:string){this.value+=s;}
  extend(s:string){this.value+=s;}
}
class Bytes {
  constructor(private bytes:Buffer){}
  iter(){return this;}
  position(test:(b:number)=>boolean){
    const bytes=this.bytes;
    for(let i=0;i<bytes.length;i++)if(test(bytes[i]))return i;
    return -1;
  }
}
export class Text {
  constructor(readonly text:string){}
  as_bytes(){return new Bytes(Buffer.from(this.text));}
  len(){return Buffer.byteLength(this.text);}
  contains(c:string){return this.text.includes(c);}
  split_at(i:number){
    // The scanner stops at the first byte outside unescaped ASCII.
    return {prefix:this.text.slice(0,i),suffix:new Text(this.text.slice(i))};
  }
  escape_default(){
    let out="";
    for(const ch of this.text)out+=escape_default(ch);
    return out;
  }
}
export function as_str(s:Symbol){return new Text(s);}
export function escape_default(ch:string){
  if(ch==="\n")return "\\n";
  if(ch==="\t")return "\\t";
  if(ch==="\r")return "\\r";
  if(ch==="\\" || ch==="'" || ch==='"')return "\\"+ch;
  const n=ch.codePointAt(0)!;
  return n>=32 && n<=126?ch:"\\u{"+n.toString(16)+"}";
}

class EscapeError {
  is_fatal(){return true;}
}
type EscapeResult={ok:true,value:string}|{ok:false,error:EscapeError};
export function unescape_str(s:Text,emit:(_:null,res:EscapeResult)=>void){
  let decoded:string;
  try {decoded=decodeRustString(s.text);}
  catch(error){
    if(!(error instanceof SyntaxError))throw error;
    emit(null,{ok:false,error:new EscapeError()});
    return;
  }
  for(const value of decoded)emit(null,{ok:true,value});
}

export {kw,sym} from "../output/rustc_span/src/symbol.partial";
export type {Option,u32} from "./compat";
// Keep Rust's u128 range even where JS numbers would round the spelling.
// Bound the significant input before asking Bun to construct a BigInt.
export const u128={
  from_str_radix(digits:string,base:number){
    if(!digits.length)return null;
    const s=digits.replace(/^0+/,"") || "0";
    if(s.length>(base===16?32:base===8?43:base===2?128:39))return null;
    const prefix=base===16?"0x":base===8?"0o":base===2?"0b":"";
    const value=BigInt(prefix+s);
    return value < (1n << 128n) ? value : null;
  }
};
