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
  copyQuad(){return new Quad(this.first,this.second,this.third,this.fourth)}
  clone=cloneTuple;
  constructor(readonly first:A,readonly second:B,readonly third:C,readonly fourth:D) {}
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
