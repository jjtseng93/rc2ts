// Numeric components borrowed from a string split. Rust splitn leaves
// separators in the last field, unlike JS String.split(pattern, limit).
import {OnceLock} from "./collections";
import {unsignedDecimal} from "./host-numbers";
import type {fmt} from "./compat";

export class Components{
  private at=0;
  constructor(private readonly text:string,private remaining:number,private readonly pattern:string){
    if(!pattern.length||!Number.isSafeInteger(remaining)||remaining<0)throw RangeError("invalid split arguments");
  }
  next(){
    if(!this.remaining)return new Component(undefined);
    const end=--this.remaining?this.text.indexOf(this.pattern,this.at):-1;
    const s=this.text.slice(this.at,end<0?this.text.length:end);
    if(end<0)this.remaining=0;
    else this.at=end+this.pattern.length;
    return new Component(s);
  }
}
class Component{
  constructor(private readonly raw:string|undefined){}
  unwrap(){
    if(this.raw===undefined)throw Error("called unwrap on a missing string");
    return new First(this.raw);
  }
  unwrap_or(s:string){return this.raw===undefined?new Component(s):this;}
  is_some(){return this.raw!==undefined;}

  parse(bits:8|16|32){
    const text=this.raw;
    if(text===undefined)return new Parsed(null);
    const r=unsignedDecimal(text,bits);
    return new Parsed(typeof r==="number"?r:null);
  }
}
class First{
  constructor(private readonly text:string){}
  splitn(limit:number,pattern:string){return new Components(this.text,limit,pattern);}
}
const missing=Symbol("missing parsed field");
class Parsed{
  constructor(private readonly n:number|null){}
  ok(){
    if(this.n===null)throw missing;
    return this.n;
  }
}
export function none(error:unknown):null{
  if(error!==missing)throw error;
  return null;
}

export function writeNumbers(out:fmt.Write,pattern:string,values:number[]):fmt.Result{
  const literals=pattern.split("{}");
  if(values.length!==literals.length-1)throw Error("wrong format arity");
  for(let i=0;i<values.length;i++){
    if(literals[i]){const result=out.write_str(literals[i]);if(!result.ok)return result;}
    const result=out.write_str(String(values[i]));
    if(!result.ok)return result;
  }
  return literals[values.length]?out.write_str(literals[values.length]):{ok:true,value:undefined};
}

// Dereferencing a OnceLock of a flat Copy record returns a fresh value.
export class CopyLock<T extends object>{
  private readonly lock=new OnceLock<T>();
  constructor(private readonly ctor:new(...args:number[])=>T){}
  get_or_init(make:()=>T):T{
    const value=this.lock.get_or_init(make);
    return Object.assign(new this.ctor(),value);
  }
}
