// A packed integer's value stays in the same bigint domain as ordinary
// u128. Host class layout is never used for FFI or bytewise storage.
import {unsigned_fmt} from "./host-unsigned";
import {u128} from "./host-words";
import {Ordering} from "./indexed-storage";

export class PackedWord {
  constructor(readonly _0:bigint){u128.check(_0);}
}
class Compare {
  constructor(private value:bigint){}
  partial_cmp(other:bigint):Ordering{
    u128.check(other);
    return this.value<other?Ordering.Less:this.value>other?Ordering.Greater:Ordering.Equal;
  }
}
export type WideWord=bigint;
export function WideWord(n:bigint){return new Compare(u128.check(n));}

class Format {
  constructor(private value:bigint){}
  fmt(f:unsigned_fmt.Formatter){return unsigned_fmt.number(this.value,f);}
  fmtX(f:unsigned_fmt.Formatter){return unsigned_fmt.number(this.value,f,"upper");}
}
export function packed_fmt(n:bigint){return new Format(u128.check(n));}
export namespace packed_fmt {
  export type Result=unsigned_fmt.Result;
  export type Formatter<L=unknown>=unsigned_fmt.Formatter<L>;
}
