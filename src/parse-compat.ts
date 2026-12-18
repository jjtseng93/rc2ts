export type { Symbol, u8, Option } from "./compat";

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
