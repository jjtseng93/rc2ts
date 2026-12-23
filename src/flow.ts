// Native storage for short-lived, single-agent borrows. Only generated
// with callbacks proven to finish synchronously and not leak the borrow.
import {OnceLock} from "./collections";
import {Chars,type str as Text} from "./compat";
export {type bool, type usize, Some, None, matchTag, debug_assert} from "./compat";
export type str<L=unknown>=Text<L>;
class TextRef {
  constructor(readonly text:string){}
  as_bytes(){return as_bytes(this.text);}
  chars(){return new Chars(this.text);}
}
export function str(s:string){return new TextRef(s);}
export const char={is_ascii_uppercase,to_ascii_lowercase};
export class RefCell<T>{
  private constructor(private readonly value:T){}
  static new<T>(value:T){return new RefCell(value);}
  borrow_mut(){return this.value;}
}
class Local<T>{
  private readonly slot=new OnceLock<T>();
  constructor(private init:()=>T){}
  with<R>(f:(value:T)=>R){return f(this.slot.get_or_init(this.init));}
}
export function thread_local<T>(init:()=>T){return new Local(init);}

export const Entry={Occupied:"Occupied",Vacant:"Vacant"} as const;
class Slot<K,V>{
  constructor(private values:Map<K,V>,private key:K){}
  get(){
    if(!this.values.has(this.key))throw Error("vacant entry");
    return this.values.get(this.key)!;
  }
  insert(value:V){this.values.set(this.key,value);return value;}
  get tag(){return this.values.has(this.key)?Entry.Occupied:Entry.Vacant;}
}
export class FxHashMap<K,V>{
  private readonly table=new Map<K,V>();
  static default<K,V>(){return new FxHashMap<K,V>();}
  entry(key:K){return new Slot(this.table,key);}
}
export {FxHashMap as HashMap};
export function b(c:string){
  if(c.length!==1||c.charCodeAt(0)>127)throw RangeError("not ASCII");
  return c.charCodeAt(0);
}
const text=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true});
export const std={
  str:{
    from_utf8(bytes:Bytes){
      const source=Uint8Array.prototype.subarray.call(bytes.data,bytes.start,bytes.end);
      try{return TextDecoder.prototype.decode.call(text,source);}catch{return null;}
    }
  },
  any:{type_name<Self extends {readonly type_name:string}>(value:Self){return value.type_name;}}
};
export function matchOk<R>(s:string|null,arms:{Ok:(s:string)=>R;Err:(n:null)=>R}){
  return s===null?arms.Err(s):arms.Ok(s);
}
export function panic():never{throw Error("explicit panic");}
export type String=string;
export const String={leak(s:string){return s;}};
export function format(pattern:string,value:string){return pattern.replace("{}",()=>value);}
function is_ascii_uppercase(c:string){return c.length===1&&c>="A"&&c<="Z";}
function to_ascii_lowercase(c:string){return is_ascii_uppercase(c)?c.toLowerCase():c;}
export class Bytes{
  constructor(readonly data:Uint8Array,readonly start:number,readonly end:number){}
  len(){return this.end-this.start;}
  at(i:number){
    if(!Number.isInteger(i)||i<0||i>=this.len())throw RangeError("index out of bounds");
    return this.data[this.start+i];
  }
  split_at(i:number){
    if(!Number.isInteger(i)||i<0||i>this.len())throw RangeError("index out of bounds");
    const mid=this.start+i;
    return [new Bytes(this.data,this.start,mid),new Bytes(this.data,mid,this.end)] as const;
  }
}
export function as_bytes(text:string){
  const data=TextEncoder.prototype.encode.call(new TextEncoder(),text);
  return new Bytes(data,0,data.length);
}

// Optional call syntax leaves the payload unevaluated when tracing is
// disabled. Publish the original pattern and fields for structured sinks.
type Fields=Readonly<Record<string,string>>;
export type TraceEvent={pattern:string;value:unknown;fields?:Fields};
const listeners=new Set<(event:TraceEvent)=>void>();
export function onTrace(visit:(event:TraceEvent)=>void){
  listeners.add(visit);
  return ()=>listeners.delete(visit);
}
type Sink=(value:unknown)=>void;
export function trace(pattern:string):Sink|undefined;
export function trace(fields:Fields,pattern:string):Sink|undefined;
export function trace(first:string|Fields,message?:string){
  if(!listeners.size)return;
  const pattern=typeof first==="string"?first:message!,fields=typeof first==="string"?undefined:first;
  return (value:unknown)=>{
    for(const sink of listeners)sink({pattern,fields,value});
  };
}
export function cases<T extends object,R extends number>(self:T,arms:readonly (readonly [T,...T[],R])[],other?:R):R{
  for(const arm of arms){
    for(let i=0;i<arm.length-1;i++)if(arm[i]===self)return arm[arm.length-1] as R;
  }
  if(other!==undefined)return other;
  throw Error("unmatched variant");
}
// Keep the arm thunks separate so the native compiler can identify each
// callee. The translator checks exhaustiveness before emitting a call.
type NumberArm=()=>number;
export function match2<T extends number>(key:T,a:T,av:NumberArm,b:T,bv:NumberArm){
  if(a===key)return Number(av());
  if(b===key)return Number(bv());
  throw Error("unmatched variant");
}
export function match3<T extends number>(key:T,a:T,av:NumberArm,b:T,bv:NumberArm,c:T,cv:NumberArm){
  if(a===key)return Number(av());
  if(b===key)return Number(bv());
  if(c===key)return Number(cv());
  throw Error("unmatched variant");
}
export function match<T extends number>(key:T,a:T,av:NumberArm,b:T,bv:NumberArm,c:T,cv:NumberArm,d:T,dv:NumberArm){
  if(a===key)return Number(av());
  if(b===key)return Number(bv());
  if(c===key)return Number(cv());
  if(d===key)return Number(dv());
  throw Error("unmatched variant");
}
export function select<T extends object|string,P extends keyof Exclude<T,string>>(v:T,unit:Extract<T,string>,yes:()=>boolean,field:P,no:(s:Exclude<T,string>[P])=>boolean):boolean;
export function select<const K extends string,S extends object,P extends keyof S>(v:K|S,unit:K,yes:()=>boolean,field:P,no:(s:S[P])=>boolean){
    if(typeof v==="string"){
      if(v!==unit)throw Error("unmatched variant");
      return yes();
    }
    return no(v[field]);
}
export class Vec<T>{
  constructor(private readonly values:readonly T[]){}
  iter(){return new Iter(this.values,0,this.values.length,false);}
}
class Iter<T>{
  constructor(private readonly values:readonly T[],private start:number,private end:number,private reversed:boolean){}
  rev(){return new Iter(this.values,this.start,this.end,!this.reversed);}
  find_map<R>(f:(t:T)=>R|null){
    while(this.start<this.end){
      const value=f(this.values[this.reversed?--this.end:this.start++]);
      if(value!==null)return value;
    }
    return null;
  }
}
// A synchronous trace-level span for one recorded argument. The caller
// supplies the name from the declaration, which also survives AOT builds.
export type SpanEvent={name:string;field:string;value:unknown};
const spans=new Set<(event:SpanEvent)=>void>();
export function onSpan(visit:(event:SpanEvent)=>void){
  spans.add(visit);
  return ()=>spans.delete(visit);
}
export function instrument<T,R>(name:string,field:string,fn:(arg:T)=>R){
  return (arg:T)=>{
    if(!spans.size)return fn(arg);
    for(const sink of spans)sink({name,field,value:arg});
    const value=fn(arg);
    for(const sink of spans)sink({name,field:"return",value});
    return value;
  };
}
