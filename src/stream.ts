import { assert } from "./compat";
export { debug_assert, type Option, type usize, type Variant } from "./compat";
export { Span } from "./parse-compat";

export function assert_ne(a:number,b:number) { assert(a!==b); }
export function pair<A,B>() {
  return (first:A,second:B)=>new Pair(first,second);
}
export function quad<A,B,C,D>() {
  return (first:A,second:B,third:C,fourth:D)=>new Quad(first,second,third,fourth);
}

// Once shared, a sequence can be read but no longer extended by the builder.
export class Vec<T> {
  private shared=false;
  private readonly values:T[]=[];
  static new<T>() { return new Vec<T>(); }
  static of<T>(value:T) {
    const v=new Vec<T>();
    v.push(value);
    return v;
  }
  push(value:T) { if (this.shared) throw Error("shared vector"); this.values.push(value); }
  len() { return this.values.length; }
  is_empty() { return this.values.length===0; }
  get(index:number) { return this.values[index] ?? null; }
  share() { this.shared=true; return this; }
}
export type Arc<T> = Omit<T,"push"|"share">;
export const Arc = {
  new<T>(value:Vec<T>):Arc<Vec<T>> { return value.share(); },
};

export class LazyLock<T extends object> {
  private value:T|null=null;
  private constructor(private readonly init:()=>T) {}
  static new<T extends object>(init:()=>T) { return new LazyLock(init); }
  clone() { return this.value ??= this.init(); }
}
export class Pair<A,B>{constructor(readonly first:A,readonly second:B){}}
export class Quad<A,B,C,D>{constructor(readonly first:A,readonly second:B,readonly third:C,readonly fourth:D){}}
