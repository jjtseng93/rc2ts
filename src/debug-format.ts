// Adapter for Debug: an impl can be used directly or bound to a value for
// one write! argument. Each piece is sent to the actual Rust formatter.
// In particular, a failed prefix must suppress later Debug calls.
import type {fmt as standard} from "./compat";
import {ThinVec,type NamedCases} from "./collections";
export namespace debug_fmt {
  export type Result=standard.Result;
  export type Formatter<L=unknown>=standard.Formatter;
  export interface Debug {debug(f:Formatter):Result;}
  export abstract class For<T> implements Debug {
    constructor(private readonly value?:T){}
    get Self():T{
      if(this.value===undefined)throw Error("no bound Debug value");
      return this.value;
    }
    abstract fmt(self:T,f:Formatter):Result;
    debug(f:Formatter):Result{return this.fmt(this.Self,f);}
  }
  // Keep slots separate even when two variants carry unrelated shapes.
  // Every constructor initializes them in the declaration's field order.
  type Slots<T,K>=T extends {kind:infer L}?T&{[P in Exclude<K,L>&string]?:undefined}:never;
  export type Cases<F>=Slots<NamedCases<F>,keyof F>;
}
function list(f:debug_fmt.Formatter,v:ThinVec<debug_fmt.Debug>):debug_fmt.Result{
  let r=f.write_str("[");
  if(!r.ok)return r;
  const values=v.as_slice();
  for(let i=0;i<values.length;i++){
    if(i){r=f.write_str(", ");if(!r.ok)return r;}
    r=values[i].debug(f);
    if(!r.ok)return r;
  }
  return f.write_str("]");
}
// Debug placeholders and decimal usize values ({}) are checked in argument order.
// Reject escaped braces and formatting flags before constructing the call.
export function write_debug(f:debug_fmt.Formatter,s:string,...args:(debug_fmt.Debug|number|bigint|ThinVec<debug_fmt.Debug>)[]):debug_fmt.Result{
  let i=0;
  for(const value of args){
    const start=s.indexOf("{",i);
    if(start>i){const r=f.write_str(s.slice(i,start));if(!r.ok)return r;}
    const r=typeof value==="number"||typeof value==="bigint"?f.write_str(String(value)):value instanceof ThinVec?list(f,value):value.debug(f);
    if(!r.ok)return r;
    i=s.indexOf("}",start)+1;
  }
  return i<s.length?f.write_str(s.slice(i)):{ok:true,value:undefined};
}

// Conditional formats may alternate between two and four arguments. Keeping
// the first four typed slots direct lets Native see their Debug implementations
// even when the caller also runs the selection engine.
type Value=debug_fmt.Debug|number|bigint|ThinVec<debug_fmt.Debug>
export function write_record(f:debug_fmt.Formatter,s:string,a?:Value,b?:Value,c?:Value,d?:Value,...rest:Value[]):debug_fmt.Result{
  let i=0;
  function part(value:Value):debug_fmt.Result{
    const start=s.indexOf("{",i);
    if(start>i){const r=f.write_str(s.slice(i,start));if(!r.ok)return r;}
    const r=typeof value==="number"||typeof value==="bigint"?f.write_str(String(value)):value instanceof ThinVec?list(f,value):value.debug(f);
    i=s.indexOf("}",start)+1;
    return r;
  }
  if(a!==undefined){const r=part(a);if(!r.ok)return r;}
  if(b!==undefined){const r=part(b);if(!r.ok)return r;}
  if(c!==undefined){const r=part(c);if(!r.ok)return r;}
  if(d!==undefined){const r=part(d);if(!r.ok)return r;}
  for(const value of rest){const r=part(value);if(!r.ok)return r;}
  return i<s.length?f.write_str(s.slice(i)):{ok:true,value:undefined};
}
