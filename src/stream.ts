import { assert } from "./compat";
export { debug_assert, type Option, type usize, type Variant } from "./compat";
export { Span } from "./token-compat";
// The Rust names denote both constructors and payload-bearing token types.
export * as token from "../output/rustc_ast/src/token.partial";
export { Token, type DelimiterValue as Delimiter, type TokenKindValue as TokenKind } from "../output/rustc_ast/src/token.partial";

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
  get(index:number) {
    if(!Number.isInteger(index) || index<0 || index>=this.values.length) return null;
    return this.values[index];
  }
  as_slice():Arc<Vec<T>> { return this; }
  iter() { return new std.slice.Iter(this.values); }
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
// Use one call target for TokenTree.clone and keep the two constructor
// calls in separate methods so Bun retains the concrete field types.
function cloneTuple<T>(this:T):T;
function cloneTuple(this:Pair<unknown,unknown>|Quad<unknown,unknown,unknown,unknown>) {
  if(this instanceof Quad) return this.copyQuad();
  return this.copyPair();
}

export class Pair<A,B> {
  copyPair(){return new Pair(this.first,this.second)}
  clone=cloneTuple;
  constructor(readonly first:A,readonly second:B) {}
}
export class Quad<A,B,C,D> {
  get first(){return this.span;}
  get second(){return this.spacing;}
  get third(){return this.delim;}
  get fourth(){return this.tts;}
  copyQuad(){return new Quad(this.span,this.spacing,this.delim,this.tts)}
  clone=cloneTuple;
  constructor(readonly span:A,readonly spacing:B,readonly delim:C,readonly tts:D) {}
}

// The string lexer propagates errors immediately, with no recovery branches.
export function Ok<T>(value:T):T { return value; }
export function Err(error:SyntaxError):never { throw error; }
export const Diag={
  mismatch() { return new SyntaxError("mismatched delimiter"); },
  close_delim_err(_delimiter:unknown) { return new SyntaxError("unexpected closing delimiter"); },
  eof_err() { return new SyntaxError("unclosed delimiter"); },
};

export { Some, None } from "./compat";
export { DUMMY_SP } from "./token-compat";

class Last<T> {
  constructor(readonly value:T|null) {}
  unwrap() {
    if(this.value===null) throw Error("empty stack");
    return this.value;
  }
}

// Keep the mutable cursor stack separate from the shared tree vector.
// Otherwise Bun merges the element shapes at Vec.pop and loses curr.next.
export class Stack<T> {
  private readonly values:T[]=[];
  static new<T>() { return new Stack<T>(); }
  len() { return this.values.length; }
  get(i:number) { return this.values[i]; }
  last() { return new Last(this.values[this.len()-1]??null); }
  pop() { return this.values.pop()??null; }
  push(value:T) { this.values.push(value); }
}

// Destructure a visible TokenTree::Delimited after the opening token check.
export function Delimited<A,B,C,D>(tree:Quad<A,B,C,D>|Pair<unknown,unknown>) {
  if(!(tree instanceof Quad) || typeof tree.third!=="number") throw Error("expected visible delimiter");
  return {dspan:tree.first,delim:tree.third,tokens:tree.fourth};
}

export {assert,Box} from "./compat";
export function unexpected_any():never { throw new SyntaxError("unexpected token"); }

// Rust impl blocks in sibling modules can extend the same parser via subclasses.
export type Ctor<Base extends abstract new (...args:never[])=>unknown,T> =
  new (...args:ConstructorParameters<Base>)=>T;

// The input vector is already shared. Advancing or peeking a slice
// iterator cannot mutate it, and exhaustion is sticky.
export namespace std {
  export interface Iterator<T> {
    next(): T|null;
    size_hint(): [number,number|null];
  }
}
export namespace std.slice {
  export class Iter<T>{
    private pos=0;
    constructor(private readonly data:readonly T[]){}
    as_slice(){return this;}
    first(){
      const i=this.pos;
      if(i>=this.data.length)return null;
      return this.data[i];
    }
    next(){return this.pos===this.data.length?null:this.data[this.pos++];}
    size_hint():[number,number]{
      const left=this.data.length-this.pos;
      return [left,left];
    }
  }
}
