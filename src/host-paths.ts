// POSIX, UTF-8 path operations. Normalization in std::path::absolute
// deliberately preserves '..' because the preceding path may be a symlink.
import {realpathSync} from "node:fs";
import {HostPath} from "./host-exec";
import type {Path,PathBuf} from "./host-api";

export namespace io{
  export class Result<T>{
    constructor(private readonly result:Promise<T>){}
    unwrap(){return this.result;}
    async ok(){try{return await this.result;}catch{return null;}}
    or_else(f:(reason:unknown)=>Result<T>){return new Result(this.recover(f));}
    private async recover(f:(reason:unknown)=>Result<T>){try{return await this.result;}catch(e){return f(e).unwrap();}}
  }
}
const realpath:(path:string)=>string=realpathSync;
export function canonicalize(path:Path):io.Result<PathBuf>{
  if(!path)return new io.Result<string>(Promise.reject(Error("cannot canonicalize an empty path")));
  return new io.Result(Promise.try(realpath,path));
}

export function absolute(path:Path):io.Result<PathBuf>{
  if(!path)return new io.Result<string>(Promise.reject(Error("cannot make an empty path absolute")));
  try{
    let base=path.startsWith("/")?(path.startsWith("//")&&!path.startsWith("///")?"//":"/"):process.cwd();
    for(const part of path.split("/")){
      if(!part||part===".")continue;
      if(!base.endsWith("/"))base+="/";
      base+=part;
    }
    if(path.endsWith("/")&&!base.endsWith("/"))base+="/";
    return new io.Result(Promise.resolve(base));
  }catch(error){return new io.Result<string>(Promise.reject(error));}
}
export function parent(path:Path){return new HostPath(path).parent().unwrap().text;}

// pathdiff compares components lexically, including unresolved '..' in a
// missing input. path.relative would instead collapse those segments.
function components(path:string){
  const out:string[]=[];
  if(path.startsWith("/"))out.push("/");
  if(path==="."||path.startsWith("./"))out.push(".");
  for(const part of path.split("/"))if(part&&part!==".")out.push(part);
  return out;
}
export function diff_paths(path:Path,base:Path):PathBuf|null{
  if(path.startsWith("/")!==base.startsWith("/"))return path.startsWith("/")?path:null;
  const a=components(path),b=components(base),out:string[]=[];
  let i=0;
  for(;i<Math.min(a.length,b.length);i++){
    if(!out.length&&String(a[i])===String(b[i]))continue;
    if(b[i]==="."){out.push(a[i]);continue;}
    if(b[i]==="..")return null;
    break;
  }
  for(let j=i;j<b.length;j++)out.push("..");
  for(let j=i;j<a.length;j++)out.push(a[j]);
  return out.join("/");
}
