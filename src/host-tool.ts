import {existsSync} from "node:fs";
import type {Result} from "./compat";

// A Unix command can print arbitrary bytes as a path. Keep the original
// byte sequence even when it isn't valid UTF-8. Rust Path::starts_with
// compares components, retains a leading CurDir and never resolves "..".
export class BytePath {
  readonly #bytes:Uint8Array;
  private constructor(bytes:Uint8Array){this.#bytes=bytes;}
  raw(){return this.#bytes.slice();}
  static from(bytes:Uint8Array){return new BytePath(new Uint8Array(bytes));}
  join(part:string){
    const x=new Uint8Array(Buffer.from(part));
    if(part.startsWith("/")||!this.#bytes.length)return new BytePath(x);
    const slash=this.#bytes[this.#bytes.length-1]===47?"":"/";
    return BytePath.from(Buffer.concat([this.#bytes,Buffer.from(slash),x]));
  }
  exists(){return !this.#bytes.includes(0)&&Promise.try(existsSync,Buffer.from(this.#bytes));}
  private components(){
    const out:string[]=[],data=this.#bytes,len=Number(data.length),raw=Buffer.from(data);
    if(data[0]===47)out.push("/");
    for(let i=0;i<len;){
      const end=Number(Uint8Array.prototype.indexOf.call(data,47,i)),j=end<0?len:end;
      if(j>i&&(!i||j!==i+1||data[i]!==46))out.push(Buffer.prototype.toString.call(raw,"hex",i,j));
      i=j+1;
    }
    return out;
  }
  starts_with(base:BytePath){
    const path=this.components(),prefix=base.components();
    for(let i=0;i<prefix.length;i++)if(prefix[i]!==path[i])return false;
    return true;
  }
}

class Next {
  constructor(readonly value:string|null){}
  expect(message:string){if(this.value===null)throw Error(message);return this.value;}
}
export function split(value:string,pattern:string){
  const items=pattern?value.split(pattern):["",...value,""];
  let i=0;
  return {next(){return new Next(items[i++]??null);}};
}

class Lines{
  constructor(private readonly values:string[]){}
  filter(fn:(line:string)=>boolean){
    const kept:string[]=[];
    for(const line of this.values)if(fn(line))kept.push(line);
    return kept;
  }
}
export function lines(text:string){
  const parts=text.split("\n"),last=parts.length-1;
  if(!text||text.endsWith("\n"))parts.pop();
  return new Lines(Array.from(parts,(s,i)=>i!==last&&s.endsWith("\r")?s.slice(0,-1):s));
}

export function unwrap_err<T,E>(result:Result<T,E>):E{
  if(!result.ok)return result.error;
  throw Error("called Result::unwrap_err() on an Ok value");
}
