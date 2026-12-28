// Ord for Rust strings compares UTF-8 bytes. JS string ordering uses UTF-16
// code units and disagrees when supplementary and BMP characters mix.
import {Ordering as Order} from "./indexed-storage";
export type str=string;
export const str={
  cmp(a:str,b:str){
    const order=Buffer.compare(Buffer.from(a),Buffer.from(b));
    return order<0?Order.Less:order>0?Order.Greater:Order.Equal;
  },
};

// The lookup receiver returns objects on success and enum ordinals on
// failure. Neither slot may contain null as its own value.
export class Result<T extends object,E extends number>{
  private constructor(private readonly value:T|null,readonly error:E|null){}
  static Ok<T extends object>(value:T){return new Result<T,never>(value,null);}
  static Err<E extends number>(error:E){return new Result<never,E>(null,error);}
  is_ok(){return this.value!==null;}
  unwrap(){
    if(this.value===null)throw Error("called Result::unwrap() on an Err value: "+String(this.error));
    return this.value;
  }
}
export function Err<E extends number>(error:E){return Result.Err(error);}
export function assert_matches<T extends object,E extends number>(v:Result<T,E>,expected:Result<never,E>){
  if(v.is_ok()||v.error!==expected.error)throw Error("assertion failed: unexpected Result");
}
export function assert_slice_eq<T>(left:readonly T[],right:readonly T[],eq:(a:T,b:T)=>boolean){
  if(left.length!==right.length||!left.every((a,i)=>eq(a,right[i])))throw Error("assertion failed: slices differ");
}
