// UTF-8 build scripts use lexical PathBuf operations. In particular,
// joining an absolute path replaces the prefix and ".." is not collapsed.
import {existsSync,mkdirSync} from "node:fs";
import {env} from "./host-exec";

// Normalize synchronous host errors before they enter Result branches.
function exists(path:string){return Promise.try(existsSync,path);}
class Exists{
  constructor(private readonly value:Promise<boolean>){}
  async unwrap_or(fallback:boolean){try{return await this.value;}catch{return fallback;}}
}
function join(base:string,part:string){
  return !base||part.startsWith("/")?part:base+(base.endsWith("/")?"":"/")+part;
}
export namespace BuildPath{
  export type Path=PathBuf;
  export function display(path:PathBuf){
    if(!(path instanceof PathBuf))throw TypeError("expected a build path");
    return path.display();
  }
  export class PathBuf{
    private constructor(private text:string){}
    static from(text:string){return new PathBuf(text);}
    display(){return this.text;}
    to_str(){return new EnvResult(this.text);}
    push(part:string){this.text=join(this.text,part);}
    join(part:PathBuf|string){return new PathBuf(join(this.text,typeof part==="string"?part:part.text));}
    with_extension(ext:string){
      if(ext.includes("/"))throw Error("extension contains a path separator");
      let text=this.text;
      while(text.endsWith("/")||text.endsWith("/."))text=text.slice(0,text.endsWith("/")?-1:-2);
      const base=text.lastIndexOf("/")+1,dot=text.lastIndexOf(".");
      const name=text.slice(base);
      if(!name||name==="."||name==="..")return new PathBuf(this.text);
      return new PathBuf((dot>base?text.slice(0,dot):text)+(ext?"."+ext:""));
    }
    try_exists(){return new Exists(exists(this.text));}
  }
}
class EnvResult{
  constructor(private readonly text:string|undefined){}
  unwrap(){
    if(this.text===undefined)throw Error("called unwrap on missing environment variable");
    return this.text;
  }
  unwrap_or(fallback:string){return this.text??fallback;}
  as_deref(){return this.text;}
}
class Directory{
  constructor(private readonly path:BuildPath.PathBuf){}
  unwrap(){return this.path;}
}
export const BuildEnv={
  var(name:string){return new EnvResult(env.var(name));},
  var_os(name:string){return new EnvResult(env.var(name));},
  current_dir(){return new Directory(BuildPath.PathBuf.from(process.cwd()));},
};

class IoResult{
  constructor(private result:Promise<unknown>){}
  async unwrap(){await this.result;}
  async unwrap_or_else(f:()=>never){try{await this.result;}catch{f();}}
}
export const BuildFs={
  create_dir_all(path:BuildPath.Path){
    const dir=path.display();
    return new IoResult(dir?Promise.try(mkdirSync,dir,{recursive:true}):Promise.resolve());
  },
  write(path:BuildPath.Path,text:string){
    return new IoResult(Bun.write(path.display(),text,{createPath:false}));
  },
};
class Tool{
  constructor(private readonly text:Promise<string|undefined>){}
  async expect(message:string){
    const path=await this.text;
    if(path===undefined)throw Error(message);
    return path;
  }
}
// The Unix implementation requires both installation variables. It
// searches VC, VS and PATH in that order, using existence, not X_OK.
async function findTool(target:string,tool:string){
  const dash=target.indexOf("-");
  const arch=dash<0?target:target.slice(0,dash);
  if(dash>=0&&!target.slice(dash+1).includes("msvc")||
     !["x64","x86_64","arm64","aarch64","arm64ec","x86","i686","i586","arm","thumbv7a"].includes(arch)||
     ["msbuild","devenv","clang","lldb","llvm","ld","lld"].some(s=>tool.includes(s)))return undefined;
  const vc=env.var("VCINSTALLDIR"),vs=env.var("VSINSTALLDIR");
  if(vc===undefined||vs===undefined)return undefined;
  for(const dirs of [vc,vs,env.var("PATH")]){
    if(dirs===undefined)continue;
    for(const dir of String(dirs).split(":")){
      const p=join(dir,tool);
      if(await exists(p))return p;
    }
  }
  return undefined;
}
export const find_msvc_tools={
  find_tool(target:string,tool:string){return new Tool(findTool(target,tool));}
};

export class ExitStatus{
  readonly #code:number;
  readonly #signal:string;
  readonly #error:string|null;
  constructor(code:number,signal:string,error:string|null=null){this.#code=Number(code);this.#signal=String(signal);this.#error=error;}
  expect(message:string){
    if(this.#error!==null)throw Error(message,{cause:this.#error});
    return this;
  }
  success(){return this.#code===0&&!this.#signal;}
  toString(){return this.#signal?"signal: "+this.#signal:"exit status: "+this.#code;}
}
export function buildFormat(pattern:string,...args:(string|number)[]){
  const pieces=pattern.split("{}");
  if(pieces.length!==args.length+1)throw Error("wrong number of arguments");
  let out=pieces[0];
  for(let i=0;i<args.length;i++)out+=String(args[i])+pieces[i+1];
  return out;
}
export function buildPrintln(pattern:string,...args:(string|number)[]){
  console.log(buildFormat(pattern,...args));
}
