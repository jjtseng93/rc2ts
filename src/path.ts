import {Span} from "./parse-compat";
export {Ident,Span} from "./parse-compat";
export type {ThinVec} from "./ast";
export type {Option} from "./compat";

export class Ref<T> {
  constructor(public value:T) {}
  unwrap():NonNullable<T> {
    if(this.value==null) throw Error("missing value");
    return this.value;
  }
}
export function Ok<T>(value:T) { return value; }
export function unsupported():never { throw SyntaxError("generic path arguments are not translated"); }
export function PathTripleColon(span:Span) { return SyntaxError("unexpected colon at byte "+span.lo); }
