import type {$Result} from "./std-checked";

// Same discriminant and payload as compat.Result. On error the next
// computation must not read its captured inputs.
export class Result<T,E>{
  constructor(readonly state:$Result<T,E>){}
  and_then<U>(f:(value:T)=>Result<U,E>):Result<U,E>{
    const state=this.state;
    return state.ok?f(state.value):new Result<U,E>(state);
  }
}
export function Ok<T>(value:T){return new Result<T,never>({ok:true,value});}
export function Err<E>(error:E){return new Result<never,E>({ok:false,error});}
