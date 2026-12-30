// Pointer-sized atomics are exposed only on 64-bit targets. Keep checked
// operations in the same bigint domain as the SharedArrayBuffer cell.
export {usize} from "./host-words";
import {quoted} from "./host-numbers";
import {cmp_str} from "./std-utf8";
import type {fmt as base} from "./compat";
import {debugString,write_fmt,writeArguments} from "./std-write-fmt";
export {write_fmt};
export {AtomicU64 as AtomicUsize,Ordering} from "./atomics";
type Scalar=bigint|number|boolean|string;
export const Ord={
  text:cmp_str,
  min(a:bigint,b:bigint){return a<b?a:b;},
  max(a:bigint,b:bigint){return a>b?a:b;},
  bool(a:boolean,b:boolean){return a===b?0:a?1:-1;},
  integer(a:number,b:number){return a<b?-1:a>b?1:0;},
  cmp(a:bigint,b:bigint){return a<b?-1:a>b?1:0;}
};

type Written=base.Result;
type WriteFailure=Extract<Written,{ok:false}>["error"];
class DebugText {
  constructor(readonly text:string){}
  toString(){return this.text;}
}
type DebugField=Scalar|DebugText;
export namespace std {
  export namespace fmt {
    export type Result=Written;
    export type Error=WriteFailure;
    export type Field=DebugField;
    export interface DebugStruct {
      field(key:string,value:DebugField):DebugStruct;
      finish():Result;
      finish_non_exhaustive():Result;
    }
    export interface DebugTuple {
      field(value:DebugField):DebugTuple;
      finish():Result;
      finish_non_exhaustive():Result;
    }
    export interface Formatter {
      write_str(value:string):Result;
      write_char(value:string):Result;
      debug_struct(name:string):DebugStruct;
      debug_tuple(name:string):DebugTuple;
    }
    export interface Debug {fmt(f:Formatter):Result;}
  }
}

// Direct and renamed type imports use the same formatter protocol.
export type Formatter=std.fmt.Formatter;
export type Result=std.fmt.Result;
export type Write=base.Write;
export type Display=std.fmt.Debug;
export type Debug=std.fmt.Debug;
export namespace fmt {
  export type Formatter=std.fmt.Formatter;
  export type Result=std.fmt.Result;
  export type Error=WriteFailure;
}

function scalar(value:DebugField){
  return typeof value==="string"?quoted(value):String(value);
}
// A builder retains its first error. Later field expressions still run
// at the call site, but no more pieces are sent to the writer.
class Fields implements std.fmt.DebugStruct,std.fmt.DebugTuple {
  private count=0;
  private failure?:Written;
  constructor(private out:std.fmt.Formatter,private name:string,private tuple:boolean){
    this.observe(out.write_str(name));
  }
  private observe(result:Written){
    if(!result.ok)this.failure=result;
  }
  private piece(text:string){
    if(!this.failure)this.observe(this.out.write_str(text));
  }
  field(value:DebugField):this;
  field(key:string,value:DebugField):this;
  field(first:DebugField,second?:DebugField){
    this.piece(this.count?", ":this.tuple?"(":" { ");
    if(!this.tuple){
      this.piece(String(first));
      this.piece(": ");
    }
    const value=second??first;
    if(!this.failure)this.observe(typeof value==="string"?debugString(this.out,value):this.out.write_str(String(value)));
    this.count++;
    return this;
  }
  finish():Written{
    if(this.tuple&&this.count===1&&!this.name)this.piece(",");
    if(this.count)this.piece(this.tuple?")":" }");
    return this.failure??{ok:true,value:undefined};
  }
  finish_non_exhaustive():Written{
    this.piece(this.tuple?this.count?", ..)":"(..)":this.count?", .. }":" { .. }");
    return this.failure??{ok:true,value:undefined};
  }
}
// Keep the caller's mutable String alive across nested formatters.
// In particular an Err leaves the already written prefix in the String.
export class FormatBuffer implements std.fmt.Formatter {
  constructor(private out:{text:string}={text:""}){}
  get text(){return this.out.text;}
  set text(value:string){this.out.text=value;}
  complete(result:Written){
    if(!result.ok)throw result.error;
    return new DebugText(this.text);
  }
  write_str(value:string):Written{this.text+=value;return {ok:true,value:undefined};}
  write_char(value:string){return this.write_str(value);}
  debug_struct(name:string){return new Fields(this,name,false);}
  debug_tuple(name:string){return new Fields(this,name,true);}
}
// Pre-render nested values once. A DebugText is distinct from a Rust
// string field, which still has to be quoted and escaped.
export const Debug={
  unit(name:string){return new DebugText(name);},
  buffer(){return new FormatBuffer();},
  tuple(name:string,fields:DebugField[]){
    const text=fields.map(scalar).join(", ");
    return new DebugText(name+"("+text+(!name&&fields.length===1?",":"")+")");
  },
  record(name:string,fields:[string,DebugField][]){
    const out=new FormatBuffer(),builder=out.debug_struct(name);
    for(const [k,v] of fields)builder.field(k,v);
    builder.finish();
    return new DebugText(out.text);
  },
  list(fields:DebugField[]){return new DebugText("["+fields.map(scalar).join(", ")+"]");}
};
type Argument=DebugField|std.fmt.Debug;
function debug(arg:std.fmt.Debug){
  const out=new FormatBuffer();
  const result=arg.fmt(out);
  if(!result.ok)throw result.error;
  return out.text;
}
function render(pattern:string,args:Argument[]){
  let i=0,start=0,text="";
  for(;;){
    const open=pattern.indexOf("{",start);
    if(open<0)break;
    const end=pattern.indexOf("}",open);
    if(end<0)throw TypeError("incomplete format argument");
    const hole=pattern.slice(open,end+1),arg=args[i++];
    text+=pattern.slice(start,open);
    if(hole==="{}"&&typeof arg!=="object")text+=String(arg);
    else if(hole==="{:?}"&&typeof arg==="object")text+=arg instanceof DebugText?String(arg):debug(arg);
    else if(/^\{:0[1-9][0-9]?x\}$/.test(hole)&&typeof arg==="bigint")
      text+=arg.toString(16).padStart(Number(hole.slice(3,-2)),"0");
    else throw TypeError("invalid format argument "+hole);
    start=end+1;
  }
  if(i!==args.length)throw TypeError("unused formatting argument");
  return text+pattern.slice(start);
}
export function format(pattern:string,...args:Argument[]){return render(pattern,args);}
export function format_args(pattern:string,...args:Scalar[]){
  const output=new FormatBuffer();
  const result=writeArguments(output,pattern,args);
  if(!result.ok)throw result.error;
  return output.text;
}
export function debug_assert_failed(pattern:string,...args:Argument[]):never{
  throw Error(render(pattern,args));
}
