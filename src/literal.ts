export {type Span} from "./parse-compat";
export {LitKind,type MetaItemLit} from "../output/rustc_ast/src/ast.partial";
export * as ast from "../output/rustc_ast/src/ast.partial";
export * as token from "./literal-token";
export type {u8,char,bool} from "./compat";
export type Result<T,E>=T;
export function Ok<T>(value:T){return value;}
export function Err(err:SyntaxError):never {throw err;}
export type LitError=SyntaxError;
export const LitError={
  InvalidSuffix(desc:string,suffix:string){
    return new SyntaxError("invalid "+desc+" suffix: "+suffix);
  }
}
export type Symbol=string;
export const Symbol={intern(buffer:BufferString){return buffer.value;}};
export {BufferString as String};
class BufferString {
  value="";
  static with_capacity(_capacity:number){return new BufferString();}
  static new(){return new BufferString();}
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

// rustc_literal_escaper is external to compiler/. Decode Rust cooked strings
// without interpreting JS-only escapes or changing unescaped UTF-8 text.
function hex(c:number){
  if(c>=48 && c<=57)return c-48;
  if(c>=65 && c<=70)return c-55;
  if(c>=97 && c<=102)return c-87;
  throw SyntaxError("invalid hex digit");
}
function decode(s:string){
  let out="",start=0;
  for(let i=0;i<s.length;){
    const next=s.indexOf("\\",i);
    if(next<0)break;
    out+=s.slice(start,next);
    i=next+1;
    const escape=s[i++];
    switch(escape){
      case "n":out+="\n";break;
      case "t":out+="\t";break;
      case "r":out+="\r";break;
      case "0":out+="\0";break;
      case "\\":case "'":case '"':out+=escape;break;
      case "\n":
        while(i<s.length && (s[i]===" " || s[i]==="\t" || s[i]==="\r" || s[i]==="\n"))i++;
        break;
      case "x":{
        const byte=hex(s.charCodeAt(i++))*16+hex(s.charCodeAt(i++));
        if(byte>127)throw SyntaxError("non-ASCII hex escape");
        out+=String.fromCharCode(byte);
        break;
      }
      case "u":{
        if(s[i++]!=="{")throw SyntaxError("missing Unicode escape brace");
        let cp=0,digits=0;
        while(i<s.length && s[i]!=="}"){
          if(s[i]==="_" && digits){i++;continue;}
          cp=cp*16+hex(s.charCodeAt(i++));
          digits++;
          if(digits>6)throw SyntaxError("Unicode escape too long");
        }
        if(!digits || s[i++]!=="}" || cp>0x10ffff || (cp>=0xd800 && cp<=0xdfff))
          throw SyntaxError("invalid Unicode scalar");
        out+=String.fromCodePoint(cp);
        break;
      }
      default:throw SyntaxError("invalid Rust escape");
    }
    start=i;
  }
  return out+s.slice(start);
}
class EscapeError {
  is_fatal(){return true;}
}
type EscapeResult={ok:true,value:string}|{ok:false,error:EscapeError};
export function unescape_str(s:Text,emit:(_:null,res:EscapeResult)=>void){
  let decoded:string;
  try {decoded=decode(s.text);}
  catch(error){
    if(!(error instanceof SyntaxError))throw error;
    emit(null,{ok:false,error:new EscapeError()});
    return;
  }
  for(const value of decoded)emit(null,{ok:true,value});
}
