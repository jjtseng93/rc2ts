import {renameSync,readFileSync,writeFileSync,existsSync} from "node:fs";
import {HostPath} from "./host-exec";
import {not_found as missing} from "./host-tree";
import {parseUnsigned} from "./std-radix";
// UTF-8 POSIX paths. Keep the explicit borrowed Path methods separate from
// raw string projections used by older callers of std::path.
import {mkdirSync,rmSync} from "node:fs";
import * as paths from "./host-paths";
import {TreeFs,join_path} from "./host-tree";
import type {TempDir as Handle} from "./manual-drop";
export type bool=boolean;
export interface AsRef<T>{as_ref():T}
export class OsStr{
  constructor(readonly text:string){
    if(!text.isWellFormed())throw TypeError("invalid UTF-8 path");
  }
  as_ref(){return this;}
  as_bytes(){return TextEncoder.prototype.encode.call(new TextEncoder(),this.text);}
}
export class Path{
  static file_name(p:string):string|null{
    if(!p.isWellFormed())throw TypeError("invalid UTF-8 path");
    return new HostPath(p).file_name().unwrap();
  }
  static join(a:string,b:string){return join_path(a,b);}
  static with_added_extension(p:string,extension:string){
    const name=Path.file_name(p);
    return !name||!extension?p:p.slice(0,p.lastIndexOf(name)+name.length)+"."+extension;
  }
  static exists(p:string){return Promise.try(existsSync,p);}
  constructor(readonly text:string){if(!text.isWellFormed())throw TypeError("invalid UTF-8 path");}
  as_ref(){return this;}
  as_bytes(){return TextEncoder.prototype.encode.call(new TextEncoder(),this.text);}
  components(){return new Components(this.text);}
  to_str(){return {unwrap:()=>this.text};}
  display(){return this.text;}
  to_path_buf(){return this.text;}
}
export type PathBuf=string;
export const PathBuf={from(value:OsString|string){return typeof value==="string"?value:value.text;}};
export const path={
  Prefix:{VerbatimDisk:1,VerbatimUNC:2},
  Component:{Prefix(p:Prefix|null):p is Prefix{return p!==null;}},
};
class Prefix{
  constructor(private readonly tag:number,readonly disk:string,readonly server:string,readonly share:string){}
  kind(){return this.tag;}
}
class Components{
  constructor(private rest:string){}
  next(){
    if(!this.rest.startsWith("\\\\?\\"))return null;
    const tail=this.rest.slice(4);
    if(/^[a-zA-Z]:(?:\\|$)/.test(tail)){
      this.rest=tail.slice(2);
      return new Prefix(path.Prefix.VerbatimDisk,tail[0].toUpperCase(),"","");
    }
    if(!tail.startsWith("UNC\\"))return null;
    const [server,share=""]=tail.slice(4).split("\\");
    this.rest=tail.slice(4+server.length+(share?1+share.length:0));
    return new Prefix(path.Prefix.VerbatimUNC,"",server,share);
  }
  as_path(){
    // Components::as_path trims empty trailing components, preserving
    // the physical root immediately after a Windows verbatim prefix.
    const root=this.rest.startsWith("\\")?1:0;
    let n=this.rest.length;
    while(n>root&&this.rest[n-1]==="\\")n--;
    return this.rest.slice(0,n);
  }
}
export class OsString{
  private constructor(public text:string){}
  static from(text:string){return new OsString(text);}
  push(t:string){this.text+=t;}
}
export function format(pattern:"{}:",disk:string){return pattern.replace("{}",disk);}
export const std={
  env:{temp_dir(){return new Path(String(Reflect.get(Bun.env,"TMPDIR")??"/tmp"));}},
  thread:{sleep(ms:number){return Bun.sleep(ms);}},
  time:{Duration:{from_millis(ms:number){return ms;}}},
};

export class CString{
  private constructor(private readonly bytes:Uint8Array){}
  static new(bytes:Uint8Array|string){return new CString(typeof bytes==="string"?TextEncoder.prototype.encode.call(new TextEncoder(),bytes):bytes);}
  unwrap(){if(this.bytes.includes(0))throw Error("interior nul byte");return this;}
  as_bytes(){return Uint8Array.from(this.bytes);}
  as_bytes_with_nul(){const b=new Uint8Array(this.bytes.length+1);b.set(this.bytes);return b;}
}
function code(e:unknown){return e instanceof Error?Reflect.get(e,"code"):undefined;}
const panics=new WeakSet<Error>();
export function panic(msg:string,path:string,err:io.Result<void>):never{
  const e=Error(msg.replace("{err}",()=>err.message()).replace("{}",()=>path));panics.add(e);throw e;
}
export namespace io{
  export const not_found=missing;
  export const ErrorKind={AlreadyExists:"EEXIST",PermissionDenied:"EACCES",Other:"Other"};
  export class Result<T>{
    private error:unknown;
    constructor(private readonly value:Promise<T>){}
    async kind(){
      try{await this.value;return null;}
      catch(e){
        if(e instanceof Error&&panics.has(e))throw e;
        this.error=e;
        switch(code(e)){
          case "EEXIST":return ErrorKind.AlreadyExists;
          case "EACCES":case "EPERM":return ErrorKind.PermissionDenied;
          default:return ErrorKind.Other;
        }
      }
    }
    message(){return String(this.error);}
    unwrap_err(){if(this.error instanceof Error)return this.error;throw this.error;}
    async is_ok(){return await this.kind()===null;}
    unwrap(){return this.value;}
    async ok(){return await this.is_ok()?this.unwrap():null;}
    or_else(f:(e:unknown)=>Result<T>){return io.run(async()=>{
      if(await this.is_ok())return this.unwrap();
      return f(this.error).unwrap();
    });}
  }
  export function run<T>(f:()=>Promise<T>){return new Result<T>(Promise.try(f));}
}
export const fs={
  hard_link(p:Path,q:Path){return new io.Result(TreeFs.hard_link(p.text,q.text));},
  remove_file(q:Path){return TreeFs.remove_file(q.text);},
  copy(p:Path,q:Path){return TreeFs.copy(p.text,q.text);},
  canonicalize(p:AsRef<Path>){return new io.Result(paths.canonicalize(p.as_ref().text).unwrap());},
};
export function absolute(p:AsRef<Path>){return new io.Result(paths.absolute(p.as_ref().text).unwrap());}
// A temporary path never serves as authority for recursive deletion. Only a
// fresh Symbol returned after mkdir can be moved into a local using binding.
const access=Symbol();
export type TempDir=symbol;
const directoryPaths=new Map<TempDir,string>();
export const TempDir={
  own(handle:TempDir){
    const path=directoryPaths.get(handle);
    if(path===undefined)throw Error("moved TempDir");
    directoryPaths.delete(handle);
    return new OwnedTempDir(access,path);
  }
};
class OwnedTempDir implements Handle{
  #live=true;
  readonly #directory:string;
  constructor(key:typeof access,path:string){
    if(key!==access)throw Error("unowned TempDir");
    this.#directory=path;
  }
  path(){
    if(!this.#live)throw Error("moved TempDir");
    return this.#directory;
  }
  keep(){const path=this.path();this.#live=false;return path;}
  [Symbol.dispose](){
    if(!this.#live)return;
    this.#live=false;
    void remove(this.#directory);
  }
}
async function remove(dir:string){
  try{await Promise.try(rmSync,dir,{recursive:true});}catch{}
}

const alphabet="0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
function random_name(){
  let value="";
  while(value.length<6){
    const bytes=Buffer.from(Bun.randomUUIDv7().slice(-12),"hex");
    for(let i=0;i<6&&value.length<6;i++){
      const b=bytes[i];
      if(b<248)value+=alphabet[b%62];
    }
  }
  return value;
}
export namespace tempfile{
  export class Builder<a,b>{
    declare private readonly lifetimes:[a,b];
    private first=".tmp";
    private last="";
    static new<a,b>(){return new Builder<a,b>();}
    prefix(p:AsRef<OsStr>){this.first=p.as_ref().text;return this;}
    suffix(p:AsRef<OsStr>){this.last=p.as_ref().text;return this;}
    tempdir_in(dir:Path){
      const prefix=this.first,suffix=this.last;
      return io.run(async()=>{
        for(let i=0;i<65536;i++){
          const path=join_path(dir.text,prefix+random_name()+suffix);
          try{await Promise.try(mkdirSync,path);}
          catch(e){if(code(e)==="EEXIST"||code(e)==="EADDRINUSE")continue;throw e;}
          try{
            const handle=Symbol();
            directoryPaths.set(handle,path);
            return handle;
          }
          catch(e){await remove(path);throw e;}
        }
        throw Error("too many temporary directories");
      });
    }
  }
}

// For a result whose OK value is a bigint and whose error is always
// text, typeof uniquely encodes the original Rust discriminant.
export type Result<T extends bigint,E extends string>=T|E;
export function Ok(t:bigint){return t;}
export function Err(e:string){return e;}
export type u64=bigint;
export const u64={
  from_str_radix(s:string,base:number){return parseUnsigned(s,base,0xffff_ffff_ffff_ffffn);}
};
export {trace as debug} from "./flow";
export {assert,Some,None,type Option} from "./compat";
export {assert_eq} from "./std-deep";
export type str=string;
export function b(s:string){return TextEncoder.prototype.encode.call(new TextEncoder(),s);}
export type SystemTime=bigint;
export const UNIX_EPOCH=0n;
export const SystemTime={
  duration_since(t:SystemTime,epoch:SystemTime){if(t<epoch)throw RangeError("before epoch");return t-epoch;},
};
export const Duration={
  new(seconds:bigint,nanos:number){
    if(seconds<0n||seconds>0xffff_ffff_ffff_ffffn||!Number.isInteger(nanos)||nanos<0||nanos>4294967295)throw RangeError("duration");
    const d=seconds*1_000_000_000n+BigInt(nanos);
    if(d/1_000_000_000n>0xffff_ffff_ffff_ffffn)throw RangeError("duration overflow");
    return d;
  },
  as_micros(d:bigint){const n=d/1_000n;if(n>0xffff_ffff_ffff_ffffn||d<0n)throw RangeError("microseconds");return n;},
  from_micros(n:bigint){if(n>0xffff_ffff_ffff_ffffn||n<0n)throw RangeError("microseconds");return n*1_000n;},
};
const readBytes:(path:string)=>Uint8Array=readFileSync;
export const std_fs={
  ...TreeFs,
  async rename(a:string,b:string){await Promise.try(renameSync,a,b);},
  async write(p:string,bytes:Uint8Array){await Promise.try(writeFileSync,p,bytes);},
  async read(p:string){return Uint8Array.from(await Promise.try(readBytes,p));},
};
export const str={
  match_indices(text:string,separator:string){
    const out:number[]=[];
    if(separator.length!==1||separator.charCodeAt(0)>127)throw Error("expected ASCII separator");
    const bytes=TextEncoder.prototype.encode.call(new TextEncoder(),text),c=separator.charCodeAt(0);
    for(let i=0;i<bytes.length;i++)if(bytes[i]===c)out.push(i);
    return out;
  },
  slice(text:string,start:number,end:number){
    const bytes=TextEncoder.prototype.encode.call(new TextEncoder(),text);
    if(start<0||end<start||end>bytes.length)throw RangeError("string slice");
    return TextDecoder.prototype.decode.call(new TextDecoder("utf8",{fatal:true,ignoreBOM:true}),
      Uint8Array.prototype.subarray.call(bytes,start,end));
  },
};
export {AtomicRef,ClonedIter,JsonWriter,MetricsFile,WallTime} from "./host-usage";
