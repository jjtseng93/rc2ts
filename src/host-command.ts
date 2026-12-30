import {env} from "./host-exec";
export const Stdio={
  inherit(){return "inherit" as const;},
  null(){return "ignore" as const;},
  piped(){return "pipe" as const;},
};
export type Stdio=ReturnType<typeof Stdio[keyof typeof Stdio]>;
type Output={stdout:Uint8Array;stderr:Uint8Array;status:number|null};
class OutputResult {
  map_err(map:(error:string)=>string):{ok:true;output:Output}|{ok:false;error:string}{
    if(!this.value)return {ok:false,error:map(globalThis.String(this.error))};
    return {ok:true,output:this.value};
  }
  constructor(readonly value:Output|undefined,readonly error?:unknown){}
  unwrap(){
    if(!this.value)throw Error("called Result::unwrap() on an Err value",{cause:this.error});
    return this.value;
  }
}
import {ExitStatus} from "./host-build";
export interface CommandExt {exec():string;}
export class Command implements CommandExt{
  private readonly cmd:string[];
  private readonly overrides=new Map<string,string>();
  private readonly removed=new Set<string>();
  private inheritEnv=true;
  private input?:Stdio;
  private out?:Stdio;
  private error?:Stdio;
  private constructor(private readonly bin:string){this.cmd=[bin];}
  static new(bin:string){return new Command(bin);}
  stdin(stream:Stdio){this.input=stream;return this;}
  stdout(stream:Stdio){this.out=stream;return this;}
  stderr(stream:Stdio){this.error=stream;return this;}
  arg(arg:string){this.cmd.push(arg);return this;}
  args(values:readonly string[]){
    for(const arg of values)this.cmd.push(arg);
    return this;
  }
  env(name:string,value:string){this.removed.delete(name);this.overrides.set(name,value);return this;}
  env_clear(){
    this.inheritEnv=false;
    this.overrides.clear();
    this.removed.clear();
    return this;
  }
  env_remove(name:string){
    if(!name||/[=\0]/.test(name))throw Error("invalid environment");
    this.overrides.delete(name);this.removed.add(name);return this;
  }
  debug(){
    let out="";
    for(const item of Array.from(this.cmd,globalThis.String))out+=(out?" ":"")+JSON.stringify(item);
    return out;
  }
  private environment(){
    // As in Command, inherit at spawn time. Keep overrides local to this
    // invocation and pass the argv array directly, without a shell.
    const vars={...(this.inheritEnv?Bun.env:{})};
    for(const key of this.removed)Reflect.deleteProperty(vars,key);
    for(const [name,value] of this.overrides){
      if(!name||/[=\0]/.test(name)||value.includes("\0"))throw Error("invalid environment");
      Object.defineProperty(vars,name,{value,enumerable:true});
    }
    if(this.cmd.some(arg=>arg.includes("\0")))throw Error("invalid process argument");
    return vars;
  }
  exec(){
    try{
      if(!process.execve)throw Error("native process replacement unavailable");
      const vars=this.environment();
      const file=this.bin.includes("/")?this.bin:Bun.which(this.bin,{PATH:this.overrides.get("PATH")??env.var("PATH")});
      if(!file)throw Error("command not found: "+this.bin);
      return process.execve(file,this.cmd,vars);
    }catch(error){return globalThis.String(error);}
  }
  inherited(cwd?:string){
    if(cwd?.includes("\0"))throw Error("invalid process argument");
    return Bun.spawnSync({cmd:this.cmd,env:this.environment(),cwd,
      stdin:this.input==="pipe"?new Uint8Array():this.input??"inherit",stdout:this.out??"inherit",stderr:this.error??"inherit"});
  }
  capture(cwd?:string){
    if(cwd?.includes("\0"))throw Error("invalid process argument");
    return Bun.spawnSync({cmd:this.cmd,env:this.environment(),cwd,
      stdin:this.input==="pipe"?new Uint8Array():this.input??"ignore",stdout:this.out??"pipe",stderr:this.error??"pipe"});
  }
  status(){
    try{
      // Extract the primitive exit status once at the Bun boundary. Signal
      // termination has a null exitCode and may expose a named signal.
      const result=this.inherited();
      let code:number|null=null,signal:string|number|undefined;
      for(const [name,value] of Object.entries(result)){
        if(name==="exitCode"&&typeof value==="number")code=value;
        if(name==="signalCode"&&(typeof value==="string"||typeof value==="number"))signal=value;
      }
      if(code===null&&!signal)throw Error("missing child status");
      return new ExitStatus(code??-1,globalThis.String(signal??""));
    }catch(e){return new ExitStatus(-1,"",globalThis.String(e));}
  }
  output(){
    try{
      const child=this.capture();
      const stdout=Reflect.get(child,"stdout")??new Uint8Array(),status=Reflect.get(child,"exitCode");
      const stderr=Reflect.get(child,"stderr")??new Uint8Array();
      if(!(stdout instanceof Uint8Array)||!(stderr instanceof Uint8Array)||status!==null&&typeof status!=="number")
        throw Error("invalid process output");
      return new OutputResult({stdout,stderr,status});
    }catch(error){return new OutputResult(undefined,error);}
  }
}
