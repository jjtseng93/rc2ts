// Only scalar, side-effect-free match operands may be lowered to eager rows.
import {Ok,Err,type Result,debug_assert_eq as check} from "./compat";
export namespace enums {
  export namespace cmp {export type Ordering=-1|0|1;}
  export const Ord={cmp(a:number,b:number):cmp.Ordering{return a<b?-1:a>b?1:0;}};
  export const debug_assert_eq=check;
  export function match<T>(value:number,arms:[number|number[],T][]){
    for(const [pattern,answer] of arms)if(typeof pattern==="number"?value===pattern:pattern.includes(value))return answer;
    throw Error("invalid discriminant");
  }
  export function try_match<T extends number>(value:string,arms:[string,T][]):Result<T,void>{
    for(const [pattern,answer] of arms)if(value===pattern)return Ok(answer);
    return Err(undefined);
  }
  export namespace fmt {
    export type Result=import("./compat").fmt.Result;
    export interface Formatter {pad(s:string):Result}
  }
  class Text {
    text="";
    pad(s:string){this.text+=String(s);return Ok(undefined);}
  }
  export function to_string<T>(self:T,display:{fmt(value:T,f:fmt.Formatter):fmt.Result}){
    const out=new Text();
    const result=display.fmt(self,out);
    if(!result.ok)throw result.error;
    return out.text;
  }
}
