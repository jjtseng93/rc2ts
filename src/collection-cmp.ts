// Ord on integer and tuple keys, including the high bit of u64. Encode
// Option<Symbol> in Rust's discriminant order (None precedes Some(0)).
// Symbol's derived Ord reads the intern index, never the string spelling.
import {Ordering as Order} from "./indexed-storage";

export function ordTriple(a:bigint,b:bigint,c:boolean){return a<<65n|b<<1n|BigInt(c);}
export function ordPair(data:[{as_u32():number}|null,number]){
  const high=data[0]===null?0:data[0].as_u32()+1;
  return BigInt(high)<<32n|BigInt(data[1]);
}

export class ScalarSlot<T>{
  #state:T;
  constructor(value:T){this.#state=value;}
  get v(){return this.#state;}
  set v(value:T){this.#state=value;}
}
export class ValueSlot<T>{constructor(public v:T){}}

export namespace valueOrder{
  export namespace cmp{
    export const Ordering=Order;
    export type Ord=number|bigint;
    export const Ord={
      cmp(a:Ord,b:Ord):Order{
        const x=BigInt(a),y=BigInt(b);
        return x<y?-1:x>y?1:0;
      },
    };
  }
  export const mem={
    swap<T>(l:ValueSlot<T>,r:ValueSlot<T>){const tmp=l.v;l.v=r.v;r.v=tmp;},
  };
}

// Only used for pure literals, discriminants and copies of integers.
// Never evaluate a guard, fallible expression or function call eagerly.
type Arm=[boolean,number]|false;
export function matchGroupsOfValues(value:number,...pairs:(Arm|number[])[]):[boolean,number|null]{
  for(let i=0;i<pairs.length;i+=2){
    if((pairs[i] as number[]).includes(value)){
      const pair=pairs[i+1] as Arm;
      return pair||[false,null];
    }
  }
  throw Error("invalid discriminant");
}
export function chooseValue(key:number,...entries:(number|boolean|null)[]):boolean|null;
export function chooseValue(key:string,...entries:(number|string)[]):number;
export function chooseValue(key:string|number,...entries:(number|string|boolean|null)[]){
  for(let i=0;i<entries.length;i+=2)if(entries[i]===key)return entries[i+1];
  throw Error("invalid discriminant");
}
