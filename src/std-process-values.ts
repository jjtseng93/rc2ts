// Keep the existing shell-free host command boundary. Starting a process
// can fail independently of the program returning a nonzero exit status.
import {Command as HostCommand,Stdio as HostStdio} from "./host-command";
import {IoError,IoKind,nativeResult,type Native,type IoResult} from "./std-io-values";
import {OsStr,Path,text,type Input} from "./std-path-values";
import type {Iterator} from "./std-iter";
export const Stdio=HostStdio;
export type Stdio=HostStdio;

export class ExitStatus{
  constructor(private readonly status:number|null){}
  success(){return this.status===0;}
  code(){return this.status;}
}
export class Output{
  constructor(readonly status:ExitStatus,readonly stdout:number[],readonly stderr:number[]){}
}
const Captured=nativeResult<Output>();
class Waited<Ok extends boolean>{
  private constructor(readonly ok:Ok,private readonly code:number|null,private readonly fault:IoError|null){}
  static success(code:number|null){return new Waited(true,code,null);}
  static failure(e:IoError){return new Waited(false,null,e);}
  get value(){
    if(!this.ok)throw TypeError("no value on Err");
    return new ExitStatus(this.code);
  }
  get error(){
    if(!this.fault)throw TypeError("no error on Ok");
    return this.fault;
  }
}
function launchError(e:unknown){
  const reason=e instanceof Error?String(Reflect.get(e,"message")):"";
  if(reason==="invalid process argument"||reason==="invalid environment")
    return IoError.new(IoKind.InvalidInput,reason);
  return IoError.system(e);
}
export class Command{
  private readonly command:HostCommand;
  private invalid=false;
  private cwd?:string;
  private constructor(private readonly bin:string){this.command=HostCommand.new(bin);}
  static new(bin:Input){return new Command(text(bin));}
  get_program(){return OsStr.new(this.bin);}
  get_current_dir(){return this.cwd===undefined?null:Path.new(this.cwd);}
  arg(part:Input){
    this.command.arg(text(part));
    return this;
  }
  args(parts:readonly Input[]){
    for(const part of parts)this.arg(part);
    return this;
  }
  args_iter(parts:Iterator<Input>){
    for(let part=parts.next();part!==null;part=parts.next())this.arg(part);
    return this;
  }
  env(key:Input,val:Input){
    this.command.env(text(key),text(val));
    return this;
  }
  envs(pairs:Iterable<readonly [Input,Input]>){
    for(const [key,val] of pairs)this.env(key,val);
    return this;
  }
  // A text iterator has no path object variants. Keep each yielded
  // string in the scalar domain before forwarding to OsStr validation.
  envs_iter(pairs:Iterator<readonly [string,string]>){
    for(let pair=pairs.next();pair!==null;pair=pairs.next()){
      const [key,val]=pair;
      this.env(String(key),String(val));
    }
    return this;
  }
  envs_os(pairs:Iterator<readonly [Input,Input]>){
    for(let pair=pairs.next();pair!==null;pair=pairs.next()){
      const [key,val]=pair;
      this.env(key,val);
    }
    return this;
  }
  env_clear(){
    this.invalid=false;
    this.command.env_clear();
    return this;
  }
  env_remove(key:Input){
    const s=text(key);
    if(!s||/[=\0]/.test(s))this.invalid=true;
    else this.command.env_remove(s);
    return this;
  }
  current_dir(dir:Input){this.cwd=text(dir);return this;}
  stdin(stream:Stdio){this.command.stdin(stream);return this;}
  stdout(stream:Stdio){this.command.stdout(stream);return this;}
  stderr(stream:Stdio){this.command.stderr(stream);return this;}
  status():IoResult<ExitStatus>{
    if(this.invalid)return Waited.failure(IoError.new(IoKind.InvalidInput,"invalid environment"));
    let child;
    try{child=this.command.inherited(this.cwd);}
    catch(e){return Waited.failure(launchError(e));}
    const status=Reflect.get(child,"exitCode");
    if(status!==null&&typeof status!=="number")throw TypeError("invalid process status");
    return Waited.success(status===null?null:Number(status));
  }
  output():Native<Output>{
    if(this.invalid)return Captured.failure(IoError.new(IoKind.InvalidInput,"invalid environment"));
    let child;
    try{child=this.command.capture(this.cwd);}
    catch(e){return Captured.failure(launchError(e));}
    const status=Reflect.get(child,"exitCode"),stdout=Reflect.get(child,"stdout")??new Uint8Array();
    const stderr=Reflect.get(child,"stderr")??new Uint8Array();
    if(!(stdout instanceof Uint8Array)||!(stderr instanceof Uint8Array)||status!==null&&typeof status!=="number")
      throw TypeError("invalid process output");
    return Captured.success(new Output(new ExitStatus(status===null?null:Number(status)),
      Array.from(stdout,Number),Array.from(stderr,Number)));
  }
}
