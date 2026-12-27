// This ordered writer only targets Display::to_string. A Rust String
// cannot report fmt::Error, so both ? and unwrap consume success.
import displayFloat from "./display-float";
export type f64=number;
export function f64(value:number){return displayFloat(value,false);}
export class Formatter{ text=""; }
export class Result{ unwrap(){} }
const success=new Result();
export function write(f:Formatter,s:string){f.text+=s;return success;}
export function Ok(){return success;}
export function matchOption<T,R>(value:T|null,arms:{Some:(x:T)=>R;None:()=>R}){
  return value===null?arms.None():arms.Some(value);
}
type Ops<T>={fmt:(self:T,f:Formatter)=>Result};
class Display<T>{
  constructor(private readonly fields:T,private readonly ops:Ops<T>){}
  to_string(){
    const f=new Formatter();
    this.ops.fmt(this.fields,f);
    return f.text;
  }
}
export function implDisplay<T>(ops:Ops<T>){
  return (fields:T)=>new Display(fields,ops);
}
