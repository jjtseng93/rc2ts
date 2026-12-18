export type { u8, Option } from "./compat";
export type Symbol = string;

// Root-context spans for the initial, unexpanded input file.
export type Span = {lo:number; hi:number};

// Opaque types only used by variants outside the selected parse path.
declare const opaque: unique symbol;
type Opaque<T> = {readonly [opaque]: T};
export type InvisibleOrigin = Opaque<"InvisibleOrigin">;
export type ErrorGuaranteed = Opaque<"ErrorGuaranteed">;
export type Ident = Opaque<"Ident">;
export type AttrStyle = Opaque<"AttrStyle">;

// Keep tuple positions in separate slots so native code doesn't need to
// bounds-check a heterogeneous array. Unit variants remain numeric.
type Fields<T> = T extends [infer A] ? {value:A}
  : T extends [infer A,infer B] ? {first:A; second:B}
  : T extends [infer A,infer B,infer C] ? {first:A; second:B; third:C}
  : never;
export type Tuple<T,F extends Partial<Record<keyof T,readonly unknown[]>>> = {
  [K in keyof T]: K extends keyof F ? {tag:T[K]} & Fields<F[K]> : T[K]
}[keyof T];

import { Chars, u32 } from "./compat";
export type { str, usize, u32 } from "./compat";
export type BytePos = u32;
export const BytePos = u32;
export const Span = {
  with_root_ctxt(lo: BytePos, hi: BytePos): Span {
    return {lo:u32(lo),hi:u32(hi)};
  },
};
export const Symbol = { intern(text:string) { return text; } };
export enum Mode { Str }
export class ParseSess {
  readonly symbol_gallery = new Map<string,Span>();
}

export function utf8(text:string,start:number,end=Buffer.byteLength(text)) {
  const chars=new Chars(text),len=chars.len();
  if (!Number.isInteger(start) || !Number.isInteger(end) || start<0 || start>end || end>len)
    throw new RangeError("UTF-8 range out of bounds");
  while (chars.len()>len-start) chars.next();
  if (chars.len()!==len-start) throw new RangeError("Invalid UTF-8 start");
  const from=chars.as_str();
  if (end===len) return from;
  while (chars.len()>len-end) chars.next();
  if (chars.len()!==len-end) throw new RangeError("Invalid UTF-8 end");
  return from.slice(0,from.length-chars.as_str().length);
}

// Only the second member of each pair belongs to the destination enum.
type Outputs<T> = T extends readonly [number,infer V,...infer R] ? V | Outputs<R> : never;
export function lookup<const T extends readonly number[]>(key:number,entries:T):Outputs<T> {
  for (let i=0;i<entries.length;i+=2) if (entries[i]===key) return entries[i+1] as Outputs<T>;
  throw new Error("unsupported token "+key);
}
