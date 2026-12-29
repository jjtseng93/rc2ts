import {existsSync} from "node:fs";
import type {Result} from "./compat";

function checked(text:string){
  if(!text.isWellFormed())throw TypeError("expected valid UTF-8 text");
  return text;
}

// Return an object even for an empty suffix: Some("") must differ from None.
export class CliArg{
  readonly text:string;
  constructor(text:string){this.text=checked(text);}
  strip_prefix(prefix:string){
    return this.text.startsWith(prefix)?new CliArg(this.text.slice(prefix.length)):null;
  }
}

// A Unix command can print arbitrary bytes as a path. Keep the original
// byte sequence even when it isn't valid UTF-8. Rust Path::starts_with
// compares components, retains a leading CurDir and never resolves "..".
export class BytePath {
  readonly #bytes:Uint8Array;
  private constructor(bytes:Uint8Array){this.#bytes=bytes;}
  raw(){return new Uint8Array(this.#bytes);}
  get display(){return Buffer.prototype.toString.call(Buffer.from(this.raw()),"utf8");}
  static from(bytes:Uint8Array|string){
    return new BytePath(new Uint8Array(typeof bytes==="string"?Buffer.from(checked(bytes)):bytes));
  }
  as_os_str(){return this;}
  is_empty(){return this.#bytes.length===0;}
  join(part:string|BytePath){
    const x=typeof part==="string"?new Uint8Array(Buffer.from(checked(part))):part.#bytes;
    if(x[0]===47||!this.#bytes.length)return new BytePath(x);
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
  cmp(other:BytePath){
    const left=this.components(),right=other.components();
    for(let i=0;i<left.length&&i<right.length;i++){
      const l=left[i],r=right[i];
      if(l!==r){
        const a=l==="/"?1:l==="2e"?2:l==="2e2e"?3:4;
        const b=r==="/"?1:r==="2e"?2:r==="2e2e"?3:4;
        return a!==b?a-b:l<r?-1:1;
      }
    }
    return left.length-right.length;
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

// Re-establish the path class at the async filesystem boundary.
export function asPath(path:BytePath){
  if(!(path instanceof BytePath))throw TypeError("expected a Unix path");
  return path;
}

// An owned Unix path used by metadata and diagnostics. Rust Path::cmp
// compares components (RootDir, CurDir, ParentDir, Normal), preserving
// non-UTF-8 bytes in Normal without substituting lossy diagnostic text.
export class OwnedPath {
  private constructor(private readonly value:BytePath){}
  static from(text:Uint8Array|string){return new OwnedPath(BytePath.from(text));}
  display(){return this.value.display;}
  raw(){return this.value.raw();}
  clone(){return OwnedPath.from(this.raw());}
  cmp(other:OwnedPath){return this.value.cmp(other.value);}
}
