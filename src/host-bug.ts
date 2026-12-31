// Primitives shared by the compiler's span and spanless diagnostics.
// The defining Rust module owns both the hook and the unwinding decision.
import {Debug} from "./std-debug-values";
import {formatLayout} from "./std-format-str";
import {Location} from "./host-callsite";
export {Location};
export type Option<T>=T|null;
export declare namespace fmt{
  type Arguments=()=>string;
}

// The source validates repr(packed(4)) and the single u64 field. Preserve
// the bits without assuming anything about the referenced span interner.
export class Span{
  constructor(readonly bits:bigint){
    if(typeof bits!=="bigint"||BigInt.asUintN(64,bits)!==bits)throw RangeError("expected u64 span");
  }
}
export function panic_any(value:unknown):never{throw value;}
export function format_args(pattern:string,values:readonly Debug[]):fmt.Arguments{
  return ()=>{
    const {fields,slots,specs}=formatLayout(pattern);
    const args=new Map(values.entries());
    let text=fields[0];
    for(let i=0;i<slots.length;i++){
      const value=args.get(slots[i]);
      if(value===undefined)throw RangeError("missing diagnostic argument");
      text+=(specs[i]==="?"?Debug.value(value):String(value))+fields[i+1];
    }
    return text;
  };
}

// Keep file names and the original bug_impl function in the defining
// module. Only the source coordinates vary across macro invocations.
type Report=(span:Option<Span>,args:fmt.Arguments,location:Location)=>never;
export function bugs(report:Report,file:string){
  function bug(line:number,column:number,pattern="impossible case reached",values:readonly Debug[]=[]):never{
    return report(null,format_args(pattern,values),Location.caller(file,line,column));
  }
  function span_bug(span:Span,line:number,column:number,pattern:string,values:readonly Debug[]=[]):never{
    return report(span,format_args(pattern,values),Location.caller(file,line,column));
  }
  return {bug,span_bug};
}

function mainThread(){
  if(!Bun.isMainThread)throw Error("function pointers cannot be shared between workers");
}
type Handler=(span:Option<Span>,args:fmt.Arguments,location:Location)=>boolean;
type Pointer<F>={readonly initial:F}|{readonly callback:F};
export class AtomicRef<F extends Handler>{
  #slot:Pointer<F>;
  private constructor(initial:Pointer<F>){this.#slot=initial;}
  static new<F extends Handler>(initial:F){
    if(typeof initial!=="function")throw TypeError("expected function");
    return new AtomicRef<F>(Object.freeze({initial}));
  }
  static callback<F extends Handler>(callback:F):Pointer<F>{
    if(typeof callback!=="function")throw TypeError("expected function");
    return Object.freeze({callback});
  }
  swap(next:Pointer<F>){
    mainThread();
    if(!Object.isFrozen(next)||typeof ("initial" in next?next.initial:next.callback)!=="function")
      throw TypeError("expected immutable function reference");
    const previous=this.#slot;
    this.#slot=next;
    return previous;
  }
  invoke(span:Option<Span>,args:fmt.Arguments,location:Location){
    mainThread();
    const ptr=this.#slot;
    return "initial" in ptr?ptr.initial(span,args,location):ptr.callback(span,args,location);
  }
}
