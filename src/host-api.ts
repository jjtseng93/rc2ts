export type {Module as GlobalModule} from "./llvm";
export {Global as GlobalValue,GlobalBindings,ByteBuffer} from "./llvm-globals";
export {Align,Size} from "./abi-measures";
export {ItemLocalId} from "./hir-id";
export type {Span as Bounds} from "./token-compat";
export {cmp,println,matchGroups,RecordSet,RecordLock,type ToString,to_string} from "./host-stats";
export {primary_span} from "./host-diagnostics";
import {text} from "./host-text";
export {ManuallyDrop,type Drop,type TempDir,type AsRefImpl} from "./manual-drop";
export {TextView,formatCapture,MessageError} from "./host-text";
export {Instant,Lock,MapLock} from "./host-clock";
export {JITBuilder} from "./host-jit";
export {FunctionDeclaration,LLVMSetLinkage,LLVMSetVisibility,LLVMSetDLLStorageClass} from "./llvm-declarations";
export {InternedList} from "./interned-list";
// Host values stay primitive where Rust only needs an immutable view.
import {env} from "./host-exec";
export {env,HostPath,OsString,expect,extend} from "./host-exec";
export {derive} from "./host-derive";
export {Simd,Mask,ptr,type Raw,type RawMut} from "./host-portable";
export {simd_transmute,simd_minimum_number_nsz,simd_maximum_number_nsz,assert_lanes_eq,type Lanes} from "./host-simd";
export {bytes,ByteSlice,compare_bytes} from "./host-bytes";
export {MutU64,assert_slice_eq as assert_bytes} from "./compat";
// Shared construction for translated records. Only the generated,
// typed factories can construct rows and choose the stored fields.
export class Row {
  protected constructor(fields:object){Object.assign(this,fields);}
}
export {Bytes,ConstPtr,PhantomData,size_of,div_ceil,type Writers,type Readers} from "./host-byte-ptr";
export {ByteVec,type Writer,type Reader} from "./host-byte-vec";
export {unwrap} from "./compat";
export {Cow} from "./compat";
export {enums} from "./host-enum-ops";
export {formatWidth,joinDisplay} from "./host-width";
export {gen,type Iterator} from "./host-gen";
export {Ops,type Ty,type Self} from "./host-trait-ops";
export {option_env,panic,assert,Vec,Some,None,unwrapOption,Option,type bool} from "./compat";
export {type getopts,unwrap_diag,Diag,EarlyDiagCtxt,UnstableOptions,is_ascii_alphabetic,is_ascii_alphanumeric} from "./host-diagnostics";
export {Chars} from "./compat";
export {Struct} from "./compat";
export type IntoIterator<T>=Iterable<T>;
export type AsRef<T extends OsStr|string>=T extends OsStr?ReturnType<T["to_owned"]>:T;
export class OsStr {
  private constructor(private readonly text:string){}
  static new(text:string){return text;}
  static as_ref(text:string){return new OsStr(text);}
  to_owned(){return this.text;}
}
export type str=string;
export type static_str=import("./compat").str<"static">;
export {VarError} from "./host-exec";
export type String=string;
export type Path=string;
export type PathBuf=string;
// The hidden track_caller argument is the source position of the first
// untracked Rust caller, independent of JIT/AOT inlining and stack layout.
export class Location<Region extends string="static">{
  private constructor(private readonly path:string,private readonly row:number,private readonly col:number){}
  static caller(file:string,line:number,column:number){return new Location(file,line,column);}
  file(){return this.path;}
  line(){return this.row;}
  column(){return this.col;}
}
class Extension{
  readonly #text:string|null;
  constructor(text:string|null){this.#text=text;}
  is_some_and(predicate:(text:string)=>boolean){return this.#text!==null&&predicate(this.#text);}
}
export const Path={
  extension(path:string){
    while(path.endsWith("/")||path.endsWith("/."))path=path.slice(0,path.endsWith("/")?-1:-2);
    const start=path.lastIndexOf("/")+1,dot=path.lastIndexOf(".");
    return new Extension(dot<=start||path.slice(start)===".."?null:path.slice(dot+1));
  },
  new(path:string){return path;},
  to_owned(path:string){return path;},
};
export const PathBuf={from(path:string){return path;}};
export const path={Path,PathBuf};

export function format(pattern:str,...args:str[]){
  let i=0;
  return pattern.replaceAll("{}",()=>args[i++]);
}

// For lazy consumers use the IntoIterator adapter rather than eagerly
// collecting the caller's input. The mapper yields owned Vec values.
export interface IntoIter<T> {
  into_iter():{flat_map<U extends {}>(fn:(item:T)=>readonly U[]):import("./host-gen").Iterator<U>};
}
class FlatMap<T,U extends {}>{
  private at=0;
  private current:readonly U[]=[];
  private offset=0;
  constructor(private items:readonly T[],private fn:(item:T)=>readonly U[]){}
  next():U|null{
    while(this.offset===this.current.length){
      if(this.at===this.items.length)return null;
      this.current=this.fn(this.items[this.at++]);
      this.offset=0;
    }
    return this.current[this.offset++];
  }
}

// Only pure adapters can use the eager map/filter operations below.
// Each split owns its storage, so collect can transfer that array.
class Iter<T> implements IntoIter<T>{
  count(){return this.items.length;}
  into_iter(){return this;}
  flat_map<U extends {}>(fn:(item:T)=>readonly U[]){return new FlatMap(this.items,fn);}
  constructor(private readonly items:readonly T[],private readonly borrowed=false){}
  map<U>(fn:(item:T)=>U){return new Iter(Array.from(this.items,fn));}
  filter(fn:(item:T)=>boolean){
    const out:T[]=[];
    for(const item of this.items)if(fn(item))out.push(item);
    return new Iter(out);
  }
  any(predicate:(value:T)=>boolean){
    for(const value of this.items)if(predicate(value))return true;
    return false;
  }
  chain(other:readonly T[]){
    return new Iter([...this.items,...other]);
  }
  collect(){return this.borrowed?this.items.slice():this.items as T[];}
}
// Keep the shared view until map visits each item. Only a bare collect
// needs a copy of the original sequence.
export function iter<T>(values:readonly T[]){return new Iter(values,true);}
export function into_iter<T>(values:T[]){return new Iter(values);}
export const IntoIterator={into_iter};

class Entry<T>{
  constructor(private readonly item:T|undefined){}
  map<U>(fn:(v:T)=>U){return this.item===undefined?null:fn(this.item);}
}
export function get<T>(values:readonly T[],at:number){
  if(!Number.isSafeInteger(at)||at<0)throw RangeError("invalid vector index");
  return new Entry(values.at(at));
}
export function remove<T>(values:T[],at:number){
  if(!Number.isSafeInteger(at)||at<0||at>=values.length)throw RangeError("index out of bounds");
  const [item]=values.splice(at,1);return item;
}

class TextView{
  constructor(private readonly text:string){}
  clone(){return this.text;}
  to_owned(){return this.text;}
  to_string(){return this.text;}
}
export function borrow(text:str){return new TextView(text);}
export const str={
  trim:text.trim,
  to_string(text:str){return text;},
  to_owned(text:str){return text;},
  contains(text:str,pattern:str){return text.includes(pattern);},
  is_empty(text:str){return text==="";},
  split_once:text.split_once,
  split(text:str,pattern:str){
    return new Iter(pattern?text.split(pattern):["",...text,""]);
  },
};

// Two independent fields can become optional in different arms of a
// split_once match. Keep both tuple slots, including empty string values.
export function match<T,A,B,C,D>(v:T|null,arms:{Some:(x:T)=>[A,B];None:()=>[C,D]}):[A|C,B|D]{
  return v===null?arms.None():arms.Some(v);
}
export {quoted,parse_usize} from "./host-numbers";

// Keep text and subprocess results at distinct allocation sites. Combining
// their payloads in one generic class loses the output record's AOT type.
class TextResult {
  constructor(private readonly value:string|undefined,private readonly error?:unknown){}
  unwrap(){
    if(this.value===undefined)throw Error("called Result::unwrap() on an Err value",{cause:this.error});
    return this.value;
  }
}
const decoder=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true});
export const String={
  from_utf8_lossy(bytes:Uint8Array){
    const lossy=new TextDecoder("utf-8",{ignoreBOM:true});
    return TextDecoder.prototype.decode.call(lossy,bytes);
  },
  from_utf8(bytes:Uint8Array){
    try{return new TextResult(TextDecoder.prototype.decode.call(decoder,bytes));}
    catch(error){return new TextResult(undefined,error);}
  }
};

export const Stdio={inherit(){return "inherit" as const;}};
type Output={stdout:Uint8Array;stderr:Uint8Array;status:number|null};
export {OwnedPath,BytePath,CliArg,asPath,split,lines,unwrap_err} from "./host-tool";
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
export {BuildEnv,BuildFs,BuildPath,find_msvc_tools,buildFormat,buildPrintln} from "./host-build";
export interface CommandExt {exec():str;}
export class Command implements CommandExt{
  private readonly cmd:string[];
  private readonly overrides=new Map<string,string>();
  private readonly removed=new Set<string>();
  private error:"inherit"|"pipe"="pipe";
  private constructor(private readonly bin:string){this.cmd=[bin];}
  static new(bin:Path){return new Command(bin);}
  stderr(stream:"inherit"){this.error=stream;return this;}
  arg(arg:string){this.cmd.push(arg);return this;}
  args(values:readonly string[]){
    for(const arg of values)this.cmd.push(arg);
    return this;
  }
  env(name:string,value:string){this.removed.delete(name);this.overrides.set(name,value);return this;}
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
    const vars={...Bun.env};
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
  status(){
    try{
      // Extract the primitive exit status once at the Bun boundary. Signal
      // termination has a null exitCode and may expose a named signal.
      const result=Bun.spawnSync({cmd:this.cmd,env:this.environment(),stdin:"inherit",stdout:"inherit",stderr:"inherit"});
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
      const vars=this.environment();
      const child=Bun.spawnSync({cmd:this.cmd,env:vars,stdin:"ignore",stdout:"pipe",stderr:this.error});
      const stdout=Reflect.get(child,"stdout"),status=Reflect.get(child,"exitCode");
      const stderr=Reflect.get(child,"stderr")??new Uint8Array();
      if(!(stdout instanceof Uint8Array)||!(stderr instanceof Uint8Array)||status!==null&&typeof status!=="number")
        throw Error("invalid process output");
      return new OutputResult({stdout,stderr,status});
    }catch(error){return new OutputResult(undefined,error);}
  }
}
const processApi={Command,Stdio,exit(code:number):never{return process.exit(code);}};
export {processApi as process};
export const std={env,process:processApi,path};

export {FxIndexMap} from "./host-index";
export {Slot,type Make,type Op} from "./host-slot";
export {f32,f64,box,type Expr,consts,intrinsics,round,exp,abs,is_nan,to_bits} from "./host-floats";
export {Atomic,Word,NonZero,black_box,assert_eq,transmute,SeqCst,type $const,
  AtomicI8,AtomicI16,AtomicI32,AtomicI64,AtomicIsize,AtomicU8,AtomicU16,AtomicU32,AtomicU64,AtomicUsize,
  i8,i16,i32,i64,i128,isize,u8,u16,u32,u64,u128,usize} from "./host-words";

// Arguments are evaluated before unwrap_or. and_then calls the closure
// only for Some and preserves null for None.
export function unwrap_or<T>(value:T|null,fallback:T):T{
  return value===null?fallback:value;
}
export function and_then<T,U>(value:T|null,next:(value:T)=>U|null):U|null{
  return value===null?null:next(value);
}
export {WideWord,PackedWord,packed_fmt} from "./host-packed-value";
export {U64,U128,unsigned_fmt,format_word,write_hex_pair,format_hex_pair,format_unsigned_hex,assert_pair_eq} from "./host-unsigned";
export {Integer,narrow,shift,assert_int_eq,type IntResult} from "./host-arithmetic";
export {fs,RowVec,pair,eprintln} from "./host-lines";
export {Script,format_io} from "./host-script";
export {match_env,panic_env} from "./host-exec";
export {type ident,type expr,extra} from "./host-fragments";
export {type Result,Ok,Err} from "./compat";
export {type DiagMessage,type DiagArgMap,Default,Suggestions} from "./host-diagnostics";
export * as fluent_bundle from "./host-fluent";
export {trace} from "./flow";
export {debug_assert} from "./compat";
export {FluentValue,FluentResource,FluentArgs,diag_iter,type ArgIterator,type DiagArg,type DiagArgName,IntoDiagArg,langid} from "./host-fluent";
export type Into<T> = T;
export {type fmt,write,AppendVec} from "./compat";
export {type Variant,type Arms,type DebugPayload,variant,write_fields} from "./host-variants";
export {span as instrument,instrument_ret,trace2} from "./host-spans";
export {slice_index as index} from "./collection-pair-set";
// A Rust Span is passed by value. Snapshot its UTF-8 byte range before the diagnostic escapes.
export function span_bug(span:{lo:number; hi?:number},message:string):never{
  const {lo,hi}=span;
  throw TypeError(`${message} at byte ${lo}`,{cause:{lo,hi}});
}
export {match_pairs,_,Values,vec} from "./host-solutions";
export {write2,interval} from "./host-term-inputs";
export {trace as debug} from "./flow";
export {DoubleEnded,matches} from "./host-adaptors";
export {assert_matches,copy} from "./host-copy";
export {bug} from "./compat";
export {FxHashSet} from "./compat";
export {diff_paths,parent,absolute,io} from "./host-paths";

export {DirEntry,TreeFs,AtomicBool,Ordering,not_found,join_path} from "./host-tree";
export * as proc_macro from "./host-token-stream";
export {TokenStream,quote,Span,Level,Diagnostic,type MultiSpan} from "./host-token-stream";
export {type Spanned,type Attribute,type SynError,Meta,syn,SynText} from "./host-token-stream";
export {LitStr,parse_macro_input} from "./host-macro-input";
export * as result from "./host-result";
export {ValueDef,Opcode,Imm64,InstructionData,type FunctionBuilder,type Value} from "./host-clif";
export {ArgSlice,os} from "./os-slice";
export {range} from "./mapped-range";
export {Arc,BytePos,RelativeBytePos,Range} from "./source";
export {FileName} from "./source-name";
export {Inline,SyntaxContext,Vec as SourceVec,assert_span_eq,SourceSome} from "./source";
export {IdIndexMap,JoinMap,Pair,CopiedRows} from "./collection-id-index";

// The caller checks this pair's format string and evaluates both arguments
// before formatting either. Replacement text must never be scanned again.
type DebugInput={debug(pretty:boolean):string};
export function format_debug_pair(pattern:string,first:DebugInput,second:DebugInput){
  let n=0;
  return pattern.replace(/\{[^{}:]*:(#?)\?\}/g,(_match,pretty:string)=>
    n++===0?first.debug(pretty==="#"):second.debug(pretty==="#"));
}
export {odht,u8 as ByteArray,Little64,Little32} from "./host-odht";
export {WordMap,BorrowedOption,byteRange} from "./collection-word-map";
export {Json,JsonMap,Text as JsonText,Values as JsonValues,serde as JsonSerde,json,fromInteger,
    type Integer as JsonInteger,type Result as JsonResult,type FromStr as JsonFromStr,ParseResult as JsonParseResult} from "./host-json";

// Structural bounds for immutable tuple wrappers. The translator checks
// the actual Deref implementation and every coercion in the receiver chain.
export {Box} from "./compat";
export type Deref<T,V>={readonly v:T}&V;
export type Unsize<U>=U;
export type CoerceUnsized<U,T extends U=U>=T;
export type DispatchFromDyn<U,T extends U=U>=T;
export {IntegerImpl} from "../output/rustc_abi/src/lib.partial";
