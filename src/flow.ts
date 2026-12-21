// Native storage for short-lived, single-agent borrows. Only generated
// with callbacks proven to finish synchronously and not leak the borrow.
import {OnceLock} from "./collections";
export {str, type bool, type usize, Some, None, matchTag as match} from "./compat";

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
  any:{type_name(value:object){return globalThis.String(Reflect.get(Reflect.get(value,"constructor"),"name"));}}
};
export function matchResult<R>(s:string|null,arms:{Ok:(s:string)=>R;Err:(n:null)=>R}){
  return s===null?arms.Err(s):arms.Ok(s);
}
export function panic():never{throw Error("explicit panic");}
export type String=string;
export const String={leak(s:string){return s;}};
export function format(pattern:string,value:string){return pattern.replace("{}",()=>value);}
export function is_ascii_uppercase(c:string){return c>="A"&&c<="Z";}
export function to_ascii_lowercase(c:string){return is_ascii_uppercase(c)?c.toLowerCase():c;}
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
export function cases<T extends object,R extends number>(self:T,arms:readonly (readonly [T,...T[],R])[],other?:R):R{
  for(const arm of arms){
    for(let i=0;i<arm.length-1;i++)if(arm[i]===self)return arm[arm.length-1] as R;
  }
  if(other!==undefined)return other;
  throw Error("unmatched variant");
}
