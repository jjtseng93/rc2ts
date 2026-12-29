// Closed private discriminants only. Their order is preserved, zero is
// reserved for None. The caller proves the largest code fits one byte.
// The Result payload is never null. Its only error is a unit struct.
export {type Option,None,u64,usize,type bool,panic,assert,assert_eq} from "./compat";
export type Result<T,E extends null>=T|E;
export function Ok<T extends {}|void>(v:T){return v;}
export function Err(e:null){return e;}
export type Options<T extends number>=Uint8Array&{[n:number]:T|0};
export function Options<T extends number>(length:number){return new Uint8Array(length) as Options<T>;}
export function Some<T extends {}>(v:T){return v;}
class Slice<T>{
  constructor(private values:ArrayLike<T>,private start:number,private end:number){
    if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end>values.length||start>end)throw RangeError("invalid slice");
  }
  iter(){return this;}
  count(){return this.end-this.start;}
  any(f:(value:T)=>boolean){
    for(let i=this.start;i<this.end;i++)if(f(this.values[i]))return true;
    return false;
  }
  take_while(f:(value:T)=>boolean){
    let i=this.start;
    while(i<this.end&&f(this.values[i]))i++;
    return new Slice(this.values,this.start,i);
  }
  array_windows(){
    const pairs:[T,T][]=[];
    for(let i=this.start+1;i<this.end;i++)pairs.push([this.values[i-1],this.values[i]]);
    return pairs;
  }
}
export function slice<T>(values:ArrayLike<T>,start:number,end=values.length){return new Slice(values,start,end);}
import {Key} from "./collection-indexed";
import type {IndexVec} from "./compat";
export function indices<I extends number,T>(values:IndexVec<I,T>,max:number){
  const key=new Key<I>(max);
  key.new(values.length);
  const out:I[]=[];
  for(let i=0;i<values.length;i++)out.push(key.new(i));
  return out;
}

// Fixed-width arithmetic and ordered option chaining for data layouts.
export {NonZero,Index} from "./compat";
export type {Idx} from "./indexed-storage";
export function wrapping_add(left:bigint,right:bigint){return BigInt.asUintN(64,left+right);}
export function rotate_right(value:bigint,bits:bigint){
  const n=BigInt.asUintN(64,value),count=bits&63n;
  return BigInt.asUintN(64,(n>>count)|(n<<(64n-count)));
}
class Chain<T extends {}>{
  constructor(private first:T|null,private second:T|null){}
  max_by_key(key:(value:T)=>bigint){
    const first=this.first,second=this.second;
    const a=first===null?null:key(first);
    const b=second===null?null:key(second);
    return b===null||a!==null&&a>b?first:second;
  }
}
export function chain<T extends {}>(a:T|null,b:T|null){return new Chain(a,b);}
