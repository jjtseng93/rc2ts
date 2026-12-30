// Pointer-sized atomics are exposed only on 64-bit targets. Keep checked
// operations in the same bigint domain as the SharedArrayBuffer cell.
export {usize} from "./host-words";
import {quoted} from "./host-numbers";
import type {fmt} from "./compat";
export {AtomicU64 as AtomicUsize,Ordering} from "./atomics";
type Scalar=bigint|number|boolean|string;
export const Ord={
  min(a:bigint,b:bigint){return a<b?a:b;},
  max(a:bigint,b:bigint){return a>b?a:b;},
  cmp(a:Scalar,b:Scalar){return a<b?-1:a>b?1:0;}
};

type Written=fmt.Result;
export namespace std {
  export namespace fmt {
    export type Result=Written;
    export interface DebugStruct {
      field(key:string,value:Scalar):DebugStruct;
      finish():Result;
    }
    export interface DebugTuple {
      field(value:Scalar):DebugTuple;
      finish():Result;
    }
    export interface Formatter {
      debug_struct(name:string):DebugStruct;
      debug_tuple(name:string):DebugTuple;
    }
    export interface Debug {fmt(f:Formatter):Result;}
  }
}

function scalar(value:Scalar){
  return typeof value==="string"?quoted(value):String(value);
}
class StructFields implements std.fmt.DebugStruct {
  private fields:string[]=[];
  constructor(private out:FormatBuffer,private name:string){}
  field(key:string,value:Scalar){
    this.fields.push(String(key)+": "+scalar(value));
    return this;
  }
  finish():Written{
    this.out.text+=this.name+(this.fields.length?" { "+this.fields.join(", ")+" }":"");
    return {ok:true,value:undefined};
  }
}
class TupleFields implements std.fmt.DebugTuple {
  private fields:string[]=[];
  constructor(private out:FormatBuffer,private name:string){}
  field(value:Scalar){
    this.fields.push(scalar(value));
    return this;
  }
  finish():Written{
    this.out.text+=this.name+(this.fields.length?"("+this.fields.join(", ")+")":"");
    return {ok:true,value:undefined};
  }
}
export class FormatBuffer implements std.fmt.Formatter {
  text="";
  debug_struct(name:string){return new StructFields(this,name);}
  debug_tuple(name:string){return new TupleFields(this,name);}
}
type Argument=Scalar|std.fmt.Debug;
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
    else if(hole==="{:?}"&&typeof arg==="object")text+=debug(arg);
    else if(/^\{:0[1-9][0-9]?x\}$/.test(hole)&&typeof arg==="bigint")
      text+=arg.toString(16).padStart(Number(hole.slice(3,-2)),"0");
    else throw TypeError("invalid format argument "+hole);
    start=end+1;
  }
  if(i!==args.length)throw TypeError("unused formatting argument");
  return text+pattern.slice(start);
}
export function format(pattern:string,...args:Argument[]){return render(pattern,args);}
export function debug_assert_failed(pattern:string,...args:Argument[]):never{
  throw Error(render(pattern,args));
}
