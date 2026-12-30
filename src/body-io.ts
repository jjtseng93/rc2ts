// Resolve aliases before lowering std::fs, std::env and std::io. A local
// module with the same spelling never provides a native operation.
import {hashMap,orderedMap} from "./body-hash-type";
import {ensure} from "./body-inputs";
import {sameBinding} from "./input-shapes";
import {parseBodyType} from "./body-type";
import {acceptsPath,acceptsOs,pathArgument} from "./body-path";
import {IoKind} from "./io-kind";
import {bool,borrowed,ident,str,term,unit,value,type BodyValues,type Term,type Value,type Variables} from "./body-values";
import type {Row} from "./item-syntax";
import type {RecordBinding,RecordScope} from "./record-index";
import type {Use} from "./use";
import type {Expr,Path} from "./body-syntax";

// A method is callable only on an actual host result. Passing the value
// through a user function erases these methods from its Rust contract.
const direct=Symbol("native I/O result");
type Direct=Value&{[direct]?:"native"|"mapped"};
export const ioResult=(input:Value)=>(input as Direct)[direct];
export function mappedIo(t:Term,ts:string):Direct{
  return {...value(t,ts),[direct]:"mapped"};
}
export {host as nativeIoResult};
function host(t:Term,ts:string):Direct{
  const v:Direct=value(t,ts);
  if(t.name==="Result")v[direct]="native";
  return v;
}
const error=term("std.io.Error"),kind=term("std.io.ErrorKind"),envError=term("std.env.VarError");
const command=term("std.process.Command"),output=term("std.process.Output");
const status=term("std.process.ExitStatus"),stream=term("std.process.Stdio");
const processKeys=new Set(["Command","Output","ExitStatus","Stdio"]);
const meta=term("std.fs.Metadata"),permissions=term("std.fs.Permissions"),fileType=term("std.fs.FileType");
const buf=term("std.path.PathBuf"),os=term("std.ffi.OsString"),string=term("String");
const result=(ok:Term,err=error)=>term("Result",ok,err);
const native=(t:Term)=>!t.def&&!t.binding&&!t.parameter&&!t.region;
const isError=(t:Term)=>native(t)&&(t.name===error.name||t.name===envError.name);
const classes=new Map([["Command",command],["Output",output],["ExitStatus",status],["Stdio",stream],
  ["IoError",error],["IoKind",kind],["VarError",envError],["Metadata",meta],["Permissions",permissions],["FileType",fileType]]);
const keys=new Map(Array.from(classes,([key,t])=>[t.name,key]));
const functions=new Map<string,Term>([
  ["fs::metadata",result(meta)],["fs::symlink_metadata",result(meta)],["fs::exists",result(bool)],
  ["fs::read",result(term("Vec",term("u8")))],["fs::read_to_string",result(string)],
  ["fs::remove_file",result(unit)],["fs::create_dir",result(unit)],["fs::remove_dir",result(unit)],
  ["fs::create_dir_all",result(unit)],["fs::remove_dir_all",result(unit)],["fs::write",result(unit)],
  ["fs::rename",result(unit)],["fs::hard_link",result(unit)],["fs::canonicalize",result(buf)],["fs::read_link",result(buf)],
  ["fs::copy",result(term("u64"))],
  ["env::var",result(string,envError)],["env::var_os",term("Option",os)],
  ["env::current_dir",result(buf)],["env::temp_dir",buf],
]);
const exported=new Map<string,string>([
  ["std::io","io"],["std::fs","fs"],["std::env","env"],
  ["std::io::Result","IoResult"],["core::io::error::Result","IoResult"],
  ["std::io::Error","IoError"],["core::io::error::Error","IoError"],
  ["std::io::ErrorKind","IoKind"],["core::io::error::ErrorKind","IoKind"],
  ["std::env::VarError","VarError"],["std::fs::Metadata","Metadata"],["std::fs::Permissions","Permissions"],
  ["std::fs::FileType","FileType"],
]);
for(const key of processKeys)exported.set("std::process::"+key,key);
for(const key of functions.keys())exported.set("std::"+key,key==="env::var"?"env_var":key.split("::")[1]);
function keyOf(b?:RecordBinding){
  if(b?.external&&(b.kind==="external"||!b.owner.local))return exported.get(b.external);
}
type Evaluate=(x:Expr,out:Row,want?:Term)=>Value;
function byteHint(x:Expr):Term|undefined{
  const byte=term("u8");
  if(x.kind==="array")return {...term("array",byte),length:x.items.length};
  if(x.kind==="macro"&&x.path.segments.at(-1)==="vec")return term("Vec",byte);
  if(x.kind==="unary"&&x.op==="&"){
    if(x.value.kind==="array")return borrowed(term("slice",byte),"shared");
    if(x.value.kind==="macro"&&x.value.path.segments.at(-1)==="vec")return borrowed(term("Vec",byte),"shared");
  }
}
function writable(t:Term){
  if(!native(t)||t.pointee||t.container)return false;
  if(t.name==="String"||t.name==="str")return true;
  const byte=t.args[0];
  return ["Vec","array","slice"].includes(t.name)&&t.args.length===1&&native(byte)&&byte.name==="u8"&&!byte.borrow;
}

export class IoValues{
  private readonly names=new Map<string,string>();
  constructor(readonly space:BodyValues,readonly cfg:ReadonlySet<string>){}
  private unix(){ensure(this.cfg.has("unix")&&!this.cfg.has("windows"),"expected Unix I/O target");}
  private use(key:string){
    this.unix();
    const local=this.names.get(key);
    if(local)return local;
    ensure(!this.space.used.has(key),"shadowed I/O helper "+key);
    this.space.used.add(key);
    this.names.set(key,key);
    return key;
  }
  register(u:Use){
    if(u.vis||u.glob||u.extern||u.local==="_")return false;
    const scope=this.space.ctx.scope,b=scope.find(u.path),key=keyOf(b);
    if(!key)return false;
    this.unix();
    const local=scope.find([u.local]);
    ensure(b&&sameBinding(local,b)&&keyOf(local)===key&&!this.names.has(key)&&!this.space.local.has(u.local),
      "invalid I/O import "+u.local);
    this.names.set(key,ident(u.local));
    return true;
  }
  external(b:RecordBinding,args:Term[]){
    const key=keyOf(b);
    if(key==="IoResult"){
      this.unix();
      ensure(args.length===1,"expected an io::Result payload");
      return result(args[0]);
    }
    const t=key&&classes.get(key);
    if(!t)return;
    this.unix();
    ensure(!args.length,"unexpected I/O type arguments");
    return t;
  }
  syntax(t:Term,from:RecordScope){
    if(!native(t)||!keys.has(t.name))return;
    const parts=t.name.split(".");
    ensure(!t.args.length&&keyOf(from.find(parts))===keys.get(t.name),"unverified standard I/O argument");
    return parseBodyType(parts.flatMap((p,i)=>i?["::",p]:[p]));
  }
  projection(t:Term){
    if(!native(t)||!keys.has(t.name))return;
    this.spelling(t);
    const key=keys.get(t.name)!;
    return 'import("@rc2ts/'+(processKeys.has(key)?"process":"io")+'-values").'+key;
  }
  private ioResult(t:Term){
    return native(t)&&t.name==="Result"&&t.args.length===2&&native(t.args[1])&&t.args[1].name===error.name&&!t.args[1].borrow;
  }
  constructorName(key:string,t:Term){
    if(this.ioResult(t))return this.use("io")+"."+key;
  }
  spelling(t:Term):string|undefined{
    if(!native(t))return;
    if(this.ioResult(t))
      return (this.names.get("IoResult")??this.use("io")+".Result")+"<"+this.space.spelling(t.args[0])+">";
    const key=keys.get(t.name);
    if(!key)return;
    if(key==="IoError"||key==="IoKind")return this.names.get(key)??this.use("io")+"."+t.name.slice(7);
    return this.use(key);
  }
  publish(){
    if(!this.names.size)return;
    const imports:string[]=[],process:string[]=[];
    for(const [key,id] of this.names){
      const list=processKeys.has(key)?process:imports;
      list.push((key==="IoResult"?"type ":"")+key+(key===id?"":" as "+id));
    }
    return [imports.length?'import { '+imports.join(", ")+' } from "@rc2ts/io-values";':"",
      process.length?'import { '+process.join(", ")+' } from "@rc2ts/process-values";':""].filter(Boolean).join("\n");
  }
  constant(p:Path,vars:Variables){
    if(p.segments.length<2||p.qualifier||p.args.some(a=>a.length))return;
    const ns=p.segments.slice(0,-1),name=p.segments.at(-1)!;
    if(vars.has(ns.join("::"))||keyOf(this.space.ctx.scope.find(ns))!=="IoKind")return;
    ensure(name!=="Uncategorized"&&typeof Reflect.get(IoKind,name)==="number","invalid io::ErrorKind "+name);
    return value(kind,this.spelling(kind)+"."+name);
  }
  private fn(key:string){
    const [ns,name]=key.split("::");
    return this.names.get(exported.get("std::"+key)!)??this.use(ns)+"."+name;
  }
  call(p:Path,vars:Variables,args:Expr[],out:Row,expr:Evaluate){
    if(p.qualifier||p.args.some(a=>a.length))return;
    const scope=this.space.ctx.scope,op=p.segments.at(-1)!,ns=p.segments.slice(0,-1);
    if(ns.length&&!vars.has(ns.join("::"))){
      if(op==="new"&&keyOf(scope.find(ns))==="Command"){
        ensure(args.length===1,"invalid Command constructor");
        const arg=expr(args[0],out);
        ensure(acceptsOs(arg.type),"expected a command name");
        return value(command,this.use("Command")+".new("+pathArgument(arg)+")",true);
      }
      if(["inherit","null","piped"].includes(op)&&keyOf(scope.find(ns))==="Stdio"){
        ensure(!args.length,"unexpected Stdio argument");
        return value(stream,this.use("Stdio")+"."+op+"()");
      }
    }
    if((op==="new"||op==="other")&&ns.length&&!vars.has(ns.join("::"))&&keyOf(scope.find(ns))==="IoError"){
      ensure(args.length===(op==="new"?2:1),"invalid io::Error constructor");
      const prefix=op==="new"?expr(args[0],out,kind).ts+", ":"";
      const setup:Row=[],msg=expr(args.at(-1)!,setup);
      ensure(!setup.length&&native(msg.type)&&["String","str"].includes(msg.type.name),"expected a string error message");
      return value(error,this.spelling(error)+"."+op+"("+prefix+pathArgument(msg)+")");
    }
    const b=scope.find(p.segments);
    if(!b||!keyOf(b))return;
    const key=b.external!.slice(5),r=functions.get(key);
    if(!r)return;
    const empty=key==="env::current_dir"||key==="env::temp_dir";
    const write=key==="fs::write",pair=write||key==="fs::rename"||key==="fs::hard_link"||key==="fs::copy";
    ensure(args.length===(empty?0:pair?2:1),"incorrect argument count for "+key);
    let arg="";
    if(!empty){
      const v=expr(args[0],out);
      ensure(key.startsWith("env::")?acceptsOs(v.type):acceptsPath(v.type),"expected a path argument for "+key);
      arg=pathArgument(v);
      if(pair){
        const setup:Row=[],other=expr(args[1],setup,write?byteHint(args[1]):undefined);
        ensure(!setup.length&&(write?writable(other.type):acceptsPath(other.type)),"invalid second argument for "+key);
        arg+=", "+pathArgument(other);
      }
    }
    return host(r,this.fn(key)+"("+arg+")");
  }
  field(t:Term,key:string){
    if(!native(t)||t.name!==output.name)return;
    if(key==="status")return {type:status};
    if(key==="stdout"||key==="stderr")return {type:term("Vec",term("u8"))};
  }
  private command(input:Value,name:string,args:Expr[],expr:Evaluate){
    if(name==="get_program"||name==="get_current_dir"){
      ensure(!args.length,"unexpected Command arguments");
      if(name==="get_current_dir")return value(term("Option",borrowed(term("std.path.Path"),"shared")),input.ts+".get_current_dir()");
      return value(borrowed(term("std.ffi.OsStr"),"shared"),input.ts+".get_program()");
    }
    ensure(input.mutable&&input.type.borrow!=="shared","E0596 immutable Command");
    const ts=input.write?.()??input.ts;
    if(name==="output"||name==="status"){
      ensure(!args.length,"unexpected launch arguments");
      return name==="output"?host(result(output),ts+".output()"):value(result(status),ts+".status()");
    }
    const streamOp=name==="stdin"||name==="stdout"||name==="stderr";
    ensure((streamOp||["arg","args","env","envs","env_remove","env_clear","current_dir"].includes(name))&&
      args.length===(name==="env"?2:name==="env_clear"?0:1),"invalid Command operation "+name);
    const setup:Row=[];
    let method=name;
    const values=args.map(a=>{
      const v=expr(a,setup),t=v.type;
      ensure(!setup.length,"nonlocal Command argument");
      if(name==="args"||name==="envs"){
        const valid=(a:Term)=>acceptsOs(a)&&!(a.name==="String"&&a.borrow==="mut");
        const pairMethod=(args:Term[])=>args.every(t=>t.name==="str"||t.name==="String")?"envs_iter":"envs_os";
        if(name==="envs"&&hashMap(t.binding)){
          ensure(t.borrow!=="mut"&&!t.pointee&&t.args.length===2&&t.args.every(valid),
            "invalid environment map");
          if(orderedMap(t.binding))return v.ts;
          method=pairMethod(t.args);
          return v.ts+".iter()";
        }
        const sequence=["Vec","slice","array"].includes(t.name);
        const cursor=t.name==="Iterator"||t.name==="IntoIterator";
        ensure(native(t)&&(sequence||cursor&&t.borrow!=="shared")&&!t.pointee,"expected a command argument iterator");
        if(cursor)method+="_iter";
        const item=t.args[0];
        if(name==="args")ensure(valid(item),"expected command arguments");
        else{
          ensure((!sequence||!t.borrow)&&native(item)&&item.name==="tuple"&&!item.borrow&&item.args.length===2&&
            item.args.every(valid),"expected an iterator of environment pairs");
          if(cursor)method=pairMethod(item.args);
        }
      }else if(streamOp)ensure(native(t)&&t.name===stream.name&&!t.borrow,"invalid stream target");
      else ensure(name==="current_dir"?acceptsPath(t):acceptsOs(t),"invalid Command argument");
      return pathArgument(v);
    });
    return value(borrowed(command,"mut"),ts+"."+method+"("+values.join(", ")+")",true);
  }
  method(input:Value,name:string,args:Expr[],types:Row[],expr:Evaluate){
    const {type:t,ts}=input;
    if(types.length||!native(t))return;
    if(t.name===command.name)return this.command(input,name,args,expr);
    if(t.name===status.name&&!args.length){
      if(name==="success")return value(bool,ts+".success()");
      if(name==="code")return value(term("Option",term("i32")),ts+".code()");
    }
    if(ioResult(input)==="native"){
      const [ok,err]=t.args;
      const apply=(r:Term,param?:Term)=>{
        ensure(args.length===Number(!!param),"invalid I/O result arguments");
        const setup:Row=[];
        const arg=param?expr(args[0],setup,param).ts:"";
        ensure(!setup.length,"nonlocal I/O argument");
        return value(r,ts+"."+name+"("+arg+")");
      };
      if(name==="unwrap")return apply(ok);
      if(name==="expect")return apply(ok,borrowed(str,"shared"));
      if(name==="is_err"||name==="is_ok")return apply(bool);
      if(name==="unwrap_or")return apply(ok,ok);
      if(name==="unwrap_or_default"&&ok.name==="String"&&!args.length)return value(ok,ts+'.unwrap_or("")');
      if(name==="unwrap_or_else")return apply(ok,term("fn",err,ok));
      if(name==="is_err_and")return apply(bool,term("fn",err,bool));
    }
    if(t.name==="Result"&&isError(t.args[1])&&(name==="unwrap"||name==="expect")){
      ensure(args.length===Number(name==="expect"),"invalid I/O result arguments");
      const setup:Row=[];
      const msg=name==="unwrap"?'"called Result::unwrap() on an Err value"':expr(args[0],setup,borrowed(str,"shared")).ts;
      ensure(!setup.length,"nonlocal I/O message");
      const fail=this.use("failIo");
      return value(t.args[0],"(($r$: "+this.space.spelling(t)+", $msg$: string) => $r$.ok ? $r$.value : "+
        fail+"($r$.error, $msg$))("+ts+", "+msg+")");
    }
    if(args.length)return;
    const call=(r:Term)=>value(r,ts+"."+name+"()");
    if(isError(t)&&name==="to_string")return call(string);
    if(t.name===error.name){
      if(name==="kind")return call(kind);
      if(name==="raw_os_error")return call(term("Option",term("i32")));
    }
    if(t.name===meta.name){
      if(name==="is_dir"||name==="is_file")return call(bool);
      if(name==="file_type")return call(fileType);
      if(name==="permissions")return call(permissions);
      if(name==="len")return call(term("u64"));
    }
    if(t.name===fileType.name&&["is_dir","is_file","is_symlink"].includes(name))return call(bool);
    if(t.name===permissions.name&&name==="readonly")return call(bool);
    if(t.name===buf.name||t.name==="std.path.Path"){
      if(["metadata","symlink_metadata","try_exists","canonicalize","read_link"].includes(name)){
        const key="fs::"+(name==="try_exists"?"exists":name);
        return host(functions.get(key)!,this.fn(key)+"("+ts+")");
      }
    }
  }
}
