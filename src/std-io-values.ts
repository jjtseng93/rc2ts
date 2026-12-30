// Synchronous std::io operations have an explicit Result boundary. All
// paths are Unix text checked by std-path-values. Keep byte reads separate
// from UTF-8 reads so invalid data never becomes a replacement character.
import {OkValue,type Result} from "./compat";
import {IoKind} from "./io-kind";
export {IoKind};
import {readFileSync,statSync,lstatSync,unlinkSync,mkdirSync,rmdirSync} from "node:fs";
import {$message,$pathCall,std} from "./std-file";
import {$decodeUTF8} from "./std-file-bytes";
import {$Metadata} from "./std-path";
import {PathBuf,OsString,text,type Input} from "./std-path-values";

function kind(code:string){
  switch(code){
    case "ENOENT":return IoKind.NotFound;
    case "EACCES":case "EPERM":return IoKind.PermissionDenied;
    case "EISDIR":return IoKind.IsADirectory;
    case "ENOTDIR":return IoKind.NotADirectory;
    case "ENOTEMPTY":return IoKind.DirectoryNotEmpty;
    case "EEXIST":return IoKind.AlreadyExists;
    case "EROFS":return IoKind.ReadOnlyFilesystem;
    case "ELOOP":return IoKind.FilesystemLoop;
    case "EINVAL":return IoKind.InvalidInput;
    case "ENOSPC":return IoKind.StorageFull;
    case "ENOMEM":return IoKind.OutOfMemory;
    case "EMFILE":case "ENFILE":return IoKind.TooManyOpenFiles;
    case "ENAMETOOLONG":return IoKind.InvalidFilename;
    case "EINTR":return IoKind.Interrupted;
    case "EPIPE":return IoKind.BrokenPipe;
    case "EAGAIN":case "EWOULDBLOCK":return IoKind.WouldBlock;
    case "EOPNOTSUPP":case "ENOSYS":return IoKind.Unsupported;
    case "E2BIG":return IoKind.ArgumentListTooLong;
    case "EBUSY":return IoKind.ResourceBusy;
    case "ETXTBSY":return IoKind.ExecutableFileBusy;
    case "EXDEV":return IoKind.CrossesDevices;
    case "EIO":return IoKind.InputOutputError;
    case "EMLINK":return IoKind.TooManyLinks;
    case "EFBIG":return IoKind.FileTooLarge;
    case "EDQUOT":return IoKind.QuotaExceeded;
    case "EDEADLK":return IoKind.Deadlock;
    case "ESPIPE":return IoKind.NotSeekable;
    case "ESTALE":return IoKind.StaleNetworkFileHandle;
    case "ETIMEDOUT":return IoKind.TimedOut;
    default:return IoKind.Uncategorized;
  }
}
export class IoError{
  private constructor(private readonly category:IoKind,readonly message:string,private readonly raw:number|null){}
  static new(k:IoKind,message:string){return new IoError(k,message,null);}
  static other(message:string){return IoError.new(IoKind.Other,message);}
  static system(cause:unknown){
    if(!(cause instanceof Error))throw cause;
    const code=Reflect.get(cause,"code"),errno=Reflect.get(cause,"errno");
    if(typeof code!=="string")throw cause;
    if(code==="ERR_INVALID_ARG_VALUE")return IoError.new(IoKind.InvalidInput,"file name contained an unexpected NUL byte");
    const raw=typeof errno==="number"&&errno!==0?Math.abs(errno):null;
    return new IoError(kind(code),$message(cause),raw);
  }
  kind(){return this.category;}
  raw_os_error(){return this.raw;}
  to_string(){return this.message;}
  toString(){return this.message;}
}
export type IoResult<T>=Result<T,IoError>;
export namespace io{
  export type Result<T>=import("./compat").Result<T,IoError>;
  export type Error=IoError;
  export type ErrorKind=IoKind;
  export const Error=IoError;
  export const ErrorKind=IoKind;
}
export class Permissions{
  constructor(private readonly mode:number){}
  readonly(){return (this.mode&0o222)===0;}
}
export class Metadata{
  private readonly type:$Metadata;
  constructor(private readonly mode:number,private readonly size:number){
    this.type=new $Metadata(mode&0o170000);
  }
  is_file(){return this.type.is_file();}
  is_dir(){return this.type.is_dir();}
  permissions(){return new Permissions(this.mode);}
  len(){
    if(!Number.isSafeInteger(this.size))throw RangeError("file size outside exact range");
    return BigInt(this.size);
  }
}
// Native methods remain available on the direct return from a syscall.
// A user-defined Result can also consist of ordinary Ok/Err records.
export type Native<T,E=IoError>=Result<T,E>&{
  unwrap():T;
  expect(message:string):T;
  is_ok():boolean;
  is_err():boolean;
  unwrap_or(fallback:T):T;
  unwrap_or_else(f:(err:E)=>T):T;
  is_err_and(test:(err:E)=>boolean):boolean;
  map_err<F>(map:(err:E)=>F):Result<T,F>;
};
// Both variants use the same methods. The private constructors keep
// the discriminant and payload coherent, including a successful unit.
export function nativeResult<T,E extends IoError|VarError=IoError>(){
  return class Outcome<Ok extends boolean>{
    private constructor(readonly ok:Ok,private readonly v:T|undefined,private readonly e:E|null){}
    static success(value:T){return new Outcome(true,value,null);}
    static failure(error:E){return new Outcome(false,undefined,error);}
    get value():T{
      if(!this.ok)throw TypeError("no value on Err");
      return this.v!;
    }
    get error():E{
      if(this.e===null)throw TypeError("no error on Ok");
      return this.e;
    }
    unwrap(){return this.expect("called Result::unwrap() on an Err value");}
    expect(message:string){return this.ok?this.value:failIo(this.error,message);}
    is_ok(){return this.ok;}
    is_err(){return !this.ok;}
    unwrap_or(fallback:T){return this.ok?this.value:fallback;}
    unwrap_or_else(f:(err:E)=>T){return this.ok?this.value:f(this.error);}
    is_err_and(test:(err:E)=>boolean){return !this.ok&&test(this.error);}
    map_err<F>(map:(err:E)=>F):Result<T,F>{
      return this.ok?new OkValue(this.value):{ok:false,error:map(this.error)};
    }
  };
}
const FileInfo=nativeResult<Metadata>(),FileBytes=nativeResult<number[]>(),Text=nativeResult<string>();
const Directory=nativeResult<PathBuf>(),Done=nativeResult<void>(),Flag=nativeResult<boolean>();
const Variable=nativeResult<string,VarError>();
const stat:(path:string)=>import("node:fs").Stats=statSync;
const lstat:(path:string)=>import("node:fs").Stats=lstatSync;
const bytes:(path:string)=>Uint8Array=readFileSync;
function attrs(path:Input,link:boolean):Native<Metadata>{
  try{
    const entry=$pathCall(text(path),link?lstat:stat);
    const mode=Number(Reflect.get(entry,"mode")),size=Number(Reflect.get(entry,"size"));
    return FileInfo.success(new Metadata(mode,size));
  }catch(e){return FileInfo.failure(IoError.system(e));}
}
export function metadata(path:Input){return attrs(path,false);}
export function symlink_metadata(path:Input){return attrs(path,true);}
export function read(path:Input):Native<number[]>{
  try{return FileBytes.success(Array.from($pathCall(text(path),bytes)));}
  catch(e){return FileBytes.failure(IoError.system(e));}
}
export function read_to_string(path:Input):Native<string>{
  let data:Uint8Array;
  try{data=$pathCall(text(path),bytes);}
  catch(e){return Text.failure(IoError.system(e));}
  try{return Text.success($decodeUTF8(data));}
  catch{return Text.failure(IoError.new(IoKind.InvalidData,"stream did not contain valid UTF-8"));}
}
export function remove_file(path:Input):Native<void>{
  try{$pathCall(text(path),unlinkSync);return Done.success(undefined);}
  catch(e){return Done.failure(IoError.system(e));}
}
export function create_dir(path:Input):Native<void>{
  try{$pathCall(text(path),mkdirSync);return Done.success(undefined);}
  catch(e){return Done.failure(IoError.system(e));}
}
export function remove_dir(path:Input):Native<void>{
  try{$pathCall(text(path),rmdirSync);return Done.success(undefined);}
  catch(e){return Done.failure(IoError.system(e));}
}
export function exists(path:Input):Native<boolean>{
  const m=metadata(path);
  if(m.ok)return Flag.success(true);
  if(m.error.kind()===IoKind.NotFound)return Flag.success(false);
  return Flag.failure(m.error);
}
export const fs={metadata,symlink_metadata,read,read_to_string,remove_file,create_dir,remove_dir,exists};

export class VarError{
  constructor(readonly name:"NotPresent"|"NotUnicode"){}
  to_string(){return this.name==="NotPresent"?"environment variable not found":"environment variable is not valid unicode";}
  toString(){return this.to_string();}
}
export function env_var(key:Input):Native<string,VarError>{
  const s=text(key);
  if(!s||s.includes("=")||s.includes("\0"))return Variable.failure(new VarError("NotPresent"));
  const v=std.env.var(s).value;
  if(v===undefined)return Variable.failure(new VarError("NotPresent"));
  if(!v.isWellFormed())return Variable.failure(new VarError("NotUnicode"));
  return Variable.success(v);
}
export function var_os(key:Input){
  const v=env_var(key);
  if(v.ok)return OsString.from(v.value);
  if(v.error.name==="NotPresent")return null;
  throw TypeError("raw environment value outside UTF-8 domain");
}
export function current_dir():Native<PathBuf>{
  try{return Directory.success(PathBuf.from(process.cwd()));}
  catch(e){return Directory.failure(IoError.system(e));}
}
export function temp_dir(){return PathBuf.from(var_os("TMPDIR")??"/tmp");}
export const env={var:env_var,var_os,current_dir,temp_dir};
export function failIo(error:IoError|VarError,message:string):never{
  const reason=String(error);
  throw Error(message+": "+reason,{cause:reason});
}
