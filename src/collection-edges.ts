// Small scalar keys use the standard JS Map equality. Pair keys consist
// of two validated indices and compare structurally. The order of an
// FxHashSet is unspecified, while FxIndexSet preserves insertion order.
export type usize=number
export type bool=boolean
export type Option<T>=T|null
export type Vec<T>=T[]
export const None=null
export function Some<T>(x:T){return x}
export type Frozen<T>=Readonly<T>
export const Frozen={freeze<T>(v:T):Frozen<T>{return v}}
export function retain(a:number[],f:(i:number)=>boolean){let r:number[]=[];for(let i of a)if(f(i))r.push(i);return r}
class PairIter<T>{
 constructor(private rows:T[]){}
 map<U>(f:(value:T)=>U){const out:U[]=[];for(const x of this.rows)out.push(f(x));return out}
}
interface Edge{source:number,target:number}
export class FxHashSet<T extends Edge>{
 readonly values:T[]=[]
 private keys=new Set<string>()
 static default<T extends Edge>(){return new FxHashSet<T>()}
 iter(){return new PairIter(this.values)}
 is_empty(){return !this.values.length}
 insert(t:T){const k=t.source+":"+t.target;if(!this.keys.has(k)){this.keys.add(k);this.values.push(t)}}
 clone(copy:(value:T)=>T){let out=FxHashSet.default<T>();for(let x of this.values)out.insert(copy(x));return out}
}
class Checked{
 constructor(private n:number){}
 map(f:(n:number)=>number){return this.n===-1?null:f(this.n)}
}
// Explicitly interned handles compare by identity. Plain JS objects do
// not satisfy Rust Copy + Eq + Hash.
export abstract class Interned {declare private readonly interned:never}
export class FxIndexSet<T>{
 private data:T[]=[]
 private index=new Map<T,number>()
 static default<T>(){return new FxIndexSet<T>()}
 iter(){return this.data.slice()}
 len(){return this.data.length}
 at(i:number){return this.data.at(i)!}
 private validate(x:T){if(typeof x!=="string"&&typeof x!=="boolean"&&typeof x!=="bigint"&&!Number.isSafeInteger(x)&&!(x instanceof Interned)) throw TypeError("non-scalar key")}
 get_index_of(x:T){this.validate(x);return new Checked(this.index.get(x)??-1)}
 insert_full(x:T):[number,boolean]{
   this.validate(x)
   const stored=this.index.get(x)
   if(stored!==undefined)return [stored,false]
   const i=this.len();this.data.push(x);this.index.set(x,i);return [i,true]
 }
 clone(){let out=FxIndexSet.default<T>();for(const x of this.data)out.insert_full(x);return out}
}
export function match(a:number|null,b:number|null,f:(x:number,y:number)=>boolean,v:boolean){return a===null||b===null?v:f(a,b)}
export function map_or<T>(a:number|null,v:T[],f:(x:number)=>T[]){return a===null?v:f(a)}
export function extend<T>(to:T[],from:T[]){for(let x of from)to.push(x)}
// A static slot for each FnOnce call site keeps the callback targets
// monomorphic in Native AOT. Only the method invocation itself is shared.
export class FnOnce<T>{
 constructor(private v:T){}
 ok<R>(f:(x:T)=>R){return f(this.v)}
 vec<R>(f:(x:T)=>R){return f(this.v)}
 lub<R>(f:(x:T)=>R){return f(this.v)}
 up<R>(f:(x:T)=>R){return f(this.v)}
 scc<R>(f:(x:T)=>R){return f(this.v)}
}
export const mem={swap<T>(a:T,b:T):[T,T]{return [b,a]}}
class Mapped<T>{constructor(private a:T[]){}collect(){return this.a}}
class Iter<T>{
 constructor(private a:T[]){}
 rev(){this.a.reverse();return this}
 map<U>(f:(x:T)=>U){const out:U[]=[];for(const x of this.a)out.push(f(x));return new Mapped(out)}
}
export const Vec={into_iter<T>(a:T[]){return new Iter(a)}}
