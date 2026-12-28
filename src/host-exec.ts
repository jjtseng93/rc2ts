import {env as runtimeEnv,type Ok,type Err} from "./compat";

// Bun exposes UTF-8 process arguments as JS strings. A mutable OsString
// appends into its own binding. A path keeps Unix lexical separators until
// the caller requests a component.
export type OsString=string;
export const OsString={
  from(text:string){return text;},
  to_str(text:string){return new OsStrView(text);},
};
class OsStrView{
  constructor(private readonly text:string){}
  unwrap(){return this.text;}
  is_some_and(predicate:(text:string)=>boolean){return predicate(this.text);}
}
// Different unwrap payloads need distinct allocation sites in native AOT.
class PathResult{
  constructor(private readonly value:HostPath|null){}
  unwrap(){
    if(this.value===null)throw Error("called unwrap() on a missing path");
    return this.value;
  }
}
class OsName{
  constructor(private readonly value:string|null){}
  unwrap(){
    if(this.value===null)throw Error("missing file name");
    return this.value;
  }
}
export class HostPath{
  constructor(readonly text:string){}
  private base(end=this.text.length){
    // A leading slash or standalone leading dot is a component. Other
    // separators and trailing CurDir segments disappear on next_back().
    while(end>1){
      if(this.text[end-1]==="/"){end--;continue;}
      if(this.text[end-1]==="."&&this.text[end-2]==="/"){end--;continue;}
      break;
    }
    return this.text.slice(0,end);
  }
  parent(){
    const base=this.base();
    if(!base||base==="/")return new PathResult(null);
    const i=base.lastIndexOf("/");
    return new PathResult(new HostPath(i<0?"":this.base(i||1)));
  }
  file_name(){
    const base=this.base(),name=base.slice(base.lastIndexOf("/")+1);
    return new OsName(!name||name==="."||name===".."?null:OsString.from(name));
  }
  to_str(){return new OsStrView(this.text);}
  join(part:string){
    if(part.startsWith("/")||!this.text)return new HostPath(part);
    return new HostPath((this.text.endsWith("/")?this.text:this.text+"/")+part);
  }
}
class ArgsOs {
  private start=1;
  skip(count:number){this.start+=count;return this;}
  collect(){
    const args:OsString[]=[];
    let i=0;
    for(const value of Array.from(Bun.argv,String))if(i++>=this.start)args.push(OsString.from(value));
    return args;
  }
}
export enum VarError{NotPresent,NotUnicode}
export const env={
  VarError,
  var:runtimeEnv.var,
  var_os(name:string){return runtimeEnv.var(name);},
  consts:{DLL_PREFIX:"lib",DLL_SUFFIX:process.platform==="darwin"?".dylib":".so"},
  current_exe(){return new PathResult(new HostPath(process.execPath));},
  args_os(){return new ArgsOs();},
  args(){return new ArgsOs();},
  set_var(name:string,value:string){
    if(!name||/[=\0]/.test(name)||value.includes("\0"))throw Error("invalid environment");
    if(!Reflect.set(Bun.env,name,value))throw Error("cannot set environment");
  },
};
export function expect<T>(value:T|null,message:string):T{
  if(value===null)throw Error(message);
  return value;
}
export function extend<T>(dest:T[],src:readonly T[]){for(const item of src)dest.push(item);}

// Each Result arm has a distinct callback signature and capture set.
// Bun.env exposes JS strings. A malformed JS string cannot be returned
// as Rust UTF-8. U+FFFD itself remains a valid Unicode scalar.
export function match_env<T>(value:string|undefined,
  ok:[typeof Ok,(arg:string)=>T],
  missing:[typeof Err,VarError.NotPresent,()=>T],
  unicode:[typeof Err,VarError.NotUnicode,(arg:string)=>T]):T{
  if(value===undefined)return missing[2]();
  if(!String.prototype.isWellFormed.call(value))return unicode[2](value);
  return ok[1](value);
}
export function panic_env(template:string,arg:string):never{
  throw Error(template.replace("{:?}",()=>JSON.stringify(arg)));
}
