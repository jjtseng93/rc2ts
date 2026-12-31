// Result::unwrap at file boundaries must preserve arbitrary bytes; neither
// terminal escapes nor the BOM are subject to newline or text conversion.
import {$decodeUTF8} from "./std-file-bytes";
import {canonical,read,readLink,write} from "./host-fs-sync";
import {env as runtime,Option,type Result} from "./compat";

// A native Bun executable uses /$bunfs/ for bundled module URLs. Its
// physical anchor is the binary. A JIT run anchors at the generated module.
// Refuse a missing or ambiguous checkout even when blessing is requested.
export function manifestDir(directory:string,location:string,digest:string){
  const main=String(Reflect.get(Reflect.get(process,"argv"),"1"));
  const path:string=main.startsWith("/$bunfs/")?Reflect.get(process,"execPath"):directory+"/";
  let result="";
  for(let i=path.lastIndexOf("/");i>=0;i=path.lastIndexOf("/",i-1)){
    const root=path.slice(0,i)+"/"+location;
    try{
      const source=read(root+"/Cargo.toml");
      if(Bun.SHA256.hash(source,"hex")===digest){
        const resolved=String(canonical(root));
        if(result&&result!==resolved)throw Error("ambiguous Cargo manifest for "+location);
        result=resolved;
      }
    }catch(e){
      if(!(e instanceof Error&&Reflect.get(e,"code")==="ENOENT"))throw e;
    }
    if(i===0)break;
  }
  if(!result)throw Error("missing matching Cargo manifest for "+location);
  return result;
}

export class PathBuf{
  private path="";
  static new(){return new PathBuf();}
  extend(parts:readonly string[]){
    for(const part of parts){
      if(part.startsWith("/")||!this.path)this.path=part;
      else this.path+=(this.path.endsWith("/")?"":"/")+part;
    }
  }
  display(){return this.path;}
}
export const fs={
  write(path:PathBuf,bytes:readonly number[]){
    const target=path.display(),parent=target.slice(0,target.lastIndexOf("/"));
    if(String(canonical(parent))!==parent)throw Error("redirected snapshot directory");
    try{
      readLink(target);
      throw Error("redirected snapshot file");
    }catch(e){
      const code=e instanceof Error?Reflect.get(e,"code"):undefined;
      if(code!=="EINVAL"&&code!=="ENOENT")throw e;
    }
    write(target,new Uint8Array(bytes));
  },
  read(path:PathBuf){return read(path.display());}
};
export const env={
  var_os(name:string){return Option(runtime.var(name)??null);}
};
export function lines(text:string){
  const result:string[]=[];
  for(let start=0;start<text.length;){
    const end=text.indexOf("\n",start);
    if(end<0){result.push(text.slice(start));break;}
    result.push(text.slice(start,end>start&&text[end-1]==="\r"?end-1:end));
    start=end+1;
  }
  return result;
}
export function utf8(data:readonly number[]){return $decodeUTF8(new Uint8Array(data));}
export function assert(ok:boolean,message:string){if(!ok)throw Error(message);}
export function assert_eq(left:string,right:string){
  if(left!==right)throw Error("assertion failed: "+JSON.stringify(left)+" != "+JSON.stringify(right));
}
export function unwrap(result:Result<void,Error>){if(!result.ok)throw result.error;}
export function equal_bytes(left:Uint8Array,right:readonly number[]){
  if(left.length!==right.length)return false;
  for(let i=0;i<right.length;i++)if(left[i]!==right[i])return false;
  return true;
}
