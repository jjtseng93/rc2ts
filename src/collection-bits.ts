// Primitive u64 operations and exact unsigned indices. Keep zero-filled
// words as BigInts to avoid truncating the high half in JS bit operators.
export type Idx=number
export type usize=number
export type u64=bigint
export type Option<T>=T|null
export const None=null
export function Some<T>(x:T){return x}
export const C={new<T extends number>(i:number){return i as T}}
export const T=C
export const u64={size_of(){return 8},trailing_zeros(x:bigint){let n=0;while(n<64&&(x&1n)===0n){n++;x>>=1n}return n}}
export type Vec<T>=T[]
export class WordVec{
 into_boxed_slice(){return this}
 private storage:bigint[]=[]
 iter(){return new WordIter(this)}
 static zero(n:number){if(n<0||!Number.isSafeInteger(n))throw RangeError();const v=new WordVec();for(let i=0;i<n;i++)v.storage.push(0n);return v}
 at(i:number){return BigInt(this.storage.at(i)!)}
 set(i:number,val:bigint){this.storage.splice(i,1,val)}
 get length(){return this.storage.length}
 slice(a:number,b:number){const v=new WordVec();v.storage=this.storage.slice(a,b);return v}
}
export const PhantomData=undefined
export type PhantomData<T>=undefined
export function assert(x:boolean){if(!x)throw RangeError()}
export class WordIter{
 for_each(f:(x:bigint)=>void){for(let x=this.next();x!==null;x=this.next())f(x)}
 private i=0
 constructor(private raw:WordVec){}
 next(){return this.i<this.raw.length?this.raw.at(this.i++):null}
}
export abstract class WordIterator<K>{
  abstract next():K|null
  map<T>(f:(i:K)=>T){const v:T[]=[];for(let i=this.next();i!==null;i=this.next())v.push(f(i));return new Collected(v)}
  find(f:(i:K)=>boolean){for(let i=this.next();i!==null;i=this.next())if(f(i))return new Found(i);return new Found<K>(null)}
}
export const usize={MAX:0xffffffffffffffffn,wrapping_add(a:bigint,b:number){return BigInt.asUintN(64,BigInt(a)+BigInt(b))},div(n:number,b:number){return Math.floor(n/b)},div_ceil(n:number,b:number){return Math.ceil(n/b)}}
export const Idx={from(n:number){const i=Number(n);if(i<0||!Number.isSafeInteger(i))throw Error();return i}}
export const Vec={with_capacity<T>(n:number){return [] as T[]}}
class Found<K>{constructor(private v:K|null){}map_or<T>(x:T,f:(i:K)=>T){return this.v===null?x:f(this.v)}}
class Collected<T>{constructor(private v:T[]){}collect(){return this.v}}
