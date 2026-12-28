import {quoted} from "./host-numbers";
import {readFileSync} from "node:fs";
const read:(path:string)=>Buffer=readFileSync;
import type {ErrorGuaranteed} from "./host-diagnostics";
export {EarlyDiagCtxt} from "./host-diagnostics";
export type String=string;
export type bool=boolean;
export type Vec<T>=T[];
export const Vec={new<T>():T[]{return [];}};
class Word {
  constructor(private readonly value:string){}
  to_string(){return this.value;}
  strip_prefix(prefix:string){return this.value.startsWith(prefix)?new Word(this.value.slice(prefix.length)):null;}
  split_once(ch:string){
    const i=this.value.indexOf(ch);
    return i<0?{kind:null,path:this}:{kind:this.value.slice(0,i),path:new Word(this.value.slice(i+ch.length))};
  }
  is_empty(){return !this.value;}
  lines(){
    const out:Word[]=[];
    for(let i=0;i<this.value.length;){
      const end=this.value.indexOf("\n",i);
      if(end<0){out.push(new Word(this.value.slice(i)));break;}
      out.push(new Word(this.value.slice(i,end-(end>i&&this.value[end-1]==="\r"?1:0))));
      i=end+1;
    }
    return {for_each(f:(s:Word)=>void){for(const text of out)f(text);}};
  }
}
export type str=Word;
export function str(text:string){return new Word(text);}

export namespace fmt {
  export type Result=void;
  export class Formatter {
    text="";
    write(s:string){this.text+=s;}
  }
}
export namespace error {
  type Display=(self:Error,fmt:fmt.Formatter)=>void;
  export class Error {
    constructor(readonly kind:string,readonly path:string,private readonly display:Display,readonly err?:io.Error){}
    toString(){const f=new fmt.Formatter();this.display(this,f);return f.text;}
  }
  export function one(kind:string,display:Display){
    return (path:string)=>new Error(kind,path,display);
  }
  export function two(kind:string,display:Display){
    return (path:string,err:io.Error)=>new Error(kind,path,display,err);
  }
}
export type Good<T>={readonly ok:true;readonly value:T;readonly error:null};
export type Bad<E>={readonly ok:false;readonly error:E};
export type Result<T,E>=Good<T>|Bad<E>;
export function Ok<E=ErrorGuaranteed>():Result<void,E>;
export function Ok<T>(value:T):Good<T>;
export function Ok<T>(value?:T):Good<T|undefined>{return {ok:true,value,error:null};}
export function Err<E>(error:E):Bad<E>{return {ok:false,error};}
export namespace io {
  export const ErrorKind={InvalidData:0,Other:1};
  export class Error{
    constructor(readonly code:number,readonly message:string){}
    kind(){return this.code;}
    toString(){return this.message;}
  }
}
class ReadResult {
  constructor(private readonly data:string,private readonly err:io.Error|null){}
  map_err<E>(f:(e:io.Error)=>E):Result<str,E>{
    if(this.err)return Err(f(this.err));
    return Ok(str(this.data));
  }
}
const decoder=new TextDecoder("utf-8",{ignoreBOM:true,fatal:true});
function decode(bytes:Uint8Array):string{
  return TextDecoder.prototype.decode.call(decoder,bytes);
}
export const fs={
  read_to_string(path:str){
    let bytes:Uint8Array;
    const name=path.to_string();
    if(name.includes("\0"))return new ReadResult("",new io.Error(io.ErrorKind.Other,"path contains a NUL byte"));
    // A private mapping of a regular argument file. A zero-length mapping
    // is rejected by mmap, while Rust treats the file as the empty string.
    try{bytes=Bun.mmap(name,{shared:false});}
    catch(e){
      if(/^Error: EINVAL: [^,]+, mmap$/.test(String(e)))return new ReadResult("",null);
      return new ReadResult("",new io.Error(io.ErrorKind.Other,String(e)));
    }
    try{return new ReadResult(decode(bytes),null);}
    catch{return new ReadResult("",new io.Error(io.ErrorKind.InvalidData,"invalid utf8"));}
  }
};

class Words {
  constructor(private readonly words:string[]){}
  into_iter(){return this;}
  for_each(f:(word:string)=>void){for(const word of this.words)f(word);}
}
class Split {
  constructor(private readonly words:string[]|null){}
  ok_or_else<E>(f:()=>E):Result<Words,E>{
    return this.words?Ok(new Words(this.words)):Err(f());
  }
}
// Shell-style lexical splitting only. No environment substitution, pathname
// expansion, command execution or Unicode normalization takes place.
function split(text:string){
  const words:string[]=[];
  let word="",started=false,quote="";
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(quote&&c===quote){quote="";continue;}
    if(!quote){
      if(c===" "||c==="\t"||c==="\n"){
        if(started)words.push(word);
        word="";started=false;continue;
      }
      if(!started&&c==="#"){
        const end=text.indexOf("\n",i);
        if(end<0)break;
        i=end;continue;
      }
      started=true;
      if(c==="'"||c==='"'){quote=c;continue;}
    }
    if(c==="\\"&&quote!=="'"){
      if(++i===text.length)return null;
      const ch=text[i];
      if(ch==="\n")continue;
      if(quote&&ch!=="$"&&ch!=="\x60"&&ch!=='"'&&ch!=="\\")word+="\\";
      word+=ch;
    }else word+=c;
  }
  if(quote)return null;
  if(started)words.push(word);
  return words;
}
export const shlex={split(text:str){return new Split(split(text.to_string()));}};
// JS argv has already replaced invalid UTF-8. For ambiguous values on Linux,
// recover the original byte suffix after Bun's runner flags. U+FFFD itself
// remains a valid argument. Never infer an invalid byte from a JS string.
function debugBytes(raw:Uint8Array){
  let result='"';
  for(let i=0;i<raw.length;){
    const b=raw[i];
    const n=b<128?1:b<224?2:b<240?3:4;
    try{
      const text=decode(Uint8Array.prototype.subarray.call(raw,i,i+n));
      result+=quoted(text).slice(1,-1);i+=n;
    }catch{
      result+="\\x"+b.toString(16).toUpperCase().padStart(2,"0");i++;
    }
  }
  return result+'"';
}
class Argument {
  constructor(private readonly text:string,private readonly invalid:string|null){}
  into_string(){return {ok:this.invalid===null,value:this.text};}
  debug(){return this.invalid??quoted(this.text);}
}
class Arguments {
  constructor(private readonly args:Argument[]){}
  enumerate(){
    const pairs:{i:number,arg:Argument}[]=[];
    for(let i=0;i<this.args.length;i++)pairs.push({i,arg:this.args[i]});
    return pairs;
  }
}
const lossy=new TextDecoder("utf-8",{ignoreBOM:true});
function rendered(bytes:Uint8Array):string{return TextDecoder.prototype.decode.call(lossy,bytes);}
async function osBytes(args:string[]){
  const parts:Uint8Array[]=[];
  let raw:Buffer;
  try{raw=await Promise.try(read,"/proc/self/cmdline");}
  catch{return null;}
  if (!Buffer.isBuffer(raw))throw Error("invalid command line");
  for(let start=0,i=0;i<Number(raw.length);i++)if(Reflect.get(raw,i)===0){
    parts.push(Uint8Array.prototype.subarray.call(raw,start,i));start=i+1;
  }
  // Only the tail after argv[0] is common to both a script and its
  // standalone binary. Bun may have inserted a script name or removed flags.
  const offset=parts.length-args.length;
  if(offset<0)return null;
  for(let i=1;i<args.length;i++)if(rendered(parts[offset+i])!==args[i])return null;
  return parts;
}
const args:string[]=[];
let first=true,raw=false;
for(const text of Array.from(Bun.argv,String)){
  if(first){first=false;continue;}
  args.push(text);if(text.includes("\uFFFD"))raw=true;
}
const bytes=raw&&(process.platform==="linux"||process.platform==="android")?await osBytes(args):null;
export const env={
  args_os(){
    const out:Argument[]=[];
    for(let i=0;i<args.length;i++){
      const arg=args[i];
      let invalid:string|null=null;
      if(!arg.isWellFormed())invalid=quoted(arg);
      else if(bytes&&arg.includes("\uFFFD")){
        const original=bytes[bytes.length-args.length+i];
        if(original&&rendered(original)===arg){
          try{decode(original);}catch{invalid=debugBytes(original);}
        }
      }
      out.push(new Argument(arg,invalid));
    }
    return new Arguments(out);
  }
};
