// Rust char is one Unicode scalar, which can span two UTF-16 code units.
export type char = string;
export type bool = boolean;
export type str = string;
export type u32 = number;
export type u8 = number;
export type Option<T> = T | null;

export type Tagged<Ids, Fields extends Record<keyof Ids, object>> = {
  [K in keyof Ids]: { tag: Ids[K] } & Fields[K]
}[keyof Ids];

// This marker exists only in the type system. Every tag is a number at runtime.
declare const payload: unique symbol;
export type Tag<N extends number, Fields> = N & { readonly [payload]: Fields };
type Value<T> = T extends Tag<infer N, infer Fields> ? { tag: N } & Fields : T;
export type Variant<T> = Value<T[keyof T]>;

class Chars {
  private offset = 0;

  constructor(private readonly text: str) {}

  next(): char | null {
    const scalar = this.text.codePointAt(this.offset);
    if (scalar === undefined) return null;
    this.offset += scalar > 0xffff ? 2 : 1;
    return String.fromCodePoint(scalar);
  }

  all(predicate: (c: char) => bool): bool {
    // Stop at the first failure, leaving any remaining scalars available.
    for (let c = this.next(); c !== null; c = this.next()) {
      if (!predicate(c)) return false;
    }
    return true;
  }
}

class Str {
  constructor(private readonly text: str) {}

  chars(): Chars {
    return new Chars(this.text);
  }
}

export function str(text: str): Str {
  return new Str(text);
}

const start = /^\p{XID_Start}$/u;
const continuation = /^\p{XID_Continue}$/u;

export const unicode_ident = {
  is_xid_start(c: char): bool {
    return start.test(c);
  },
  is_xid_continue(c: char): bool {
    return continuation.test(c);
  },
};
