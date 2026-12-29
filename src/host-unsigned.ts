// Rust unsigned integer formatting and widening. Both widths keep bigint
// storage; the wrapper exists only at a method call boundary.
import type {fmt as standard} from "./compat";
import {Integer} from "./host-arithmetic";
import {u64,u128} from "./host-words";

export type U64=bigint;
export const U64=class extends Integer {
  constructor(n:bigint){super(u64,n);}
  static cast(n:bigint){return u64.cast(n);}
  static to_le_bytes(n:bigint){return u64.to_le_bytes(n);}
  static from_le_bytes(bytes:import("./host-byte-ptr").Bytes){return u64.from_le_bytes(bytes);}
};
export type U128=bigint;
export const U128=class extends Integer {
  constructor(n:bigint){super(u128,n);}
  static from(n:bigint){return u64.check(n);}
};
export namespace unsigned_fmt {
  export type Result=standard.Result;
  export type Formatter<L=unknown> = standard.Formatter & {
    readonly options?: {
      debug_hex?:"lower"|"upper";sign_plus?:boolean;alternate?:boolean;
      width?:number;zero_pad?:boolean;align?:"left"|"right"|"center";fill?:string;
    }
  };
  export class LowerHex {
    static fmt(n:bigint,f:Formatter){return number(n,f,"lower");}
  }
  export function number(n:bigint,f:Formatter,hex?:string):Result{
    const opt=f.options,sign=opt?.sign_plus?"+":"",prefix=hex&&opt?.alternate?"0x":"";
    const min=opt?.width??0,fill=opt?.zero_pad?"0":opt?.fill??" ";
    if(!Number.isInteger(min)||min<0||min>65535||!fill.isWellFormed()||Array.from(fill).length!==1)
      throw RangeError("invalid integer formatting option");
    let text=n.toString(hex?16:10);
    if(hex==="upper")text=text.toUpperCase();
    const count=Math.max(0,min-sign.length-prefix.length-text.length);
    const align=opt?.zero_pad?"right":opt?.align;
    const left=align==="left"?0:align==="center"?count>>1:count;
    // Propagate the first write error before formatting the next piece.
    if(!opt?.zero_pad)for(let i=0;i<left;i++){const r=f.write_str(fill);if(!r.ok)return r;}
    if(sign){const r=f.write_str(sign);if(!r.ok)return r;}
    if(prefix){const r=f.write_str(prefix);if(!r.ok)return r;}
    if(opt?.zero_pad)for(let i=0;i<left;i++){const r=f.write_str(fill);if(!r.ok)return r;}
    const result=f.write_str(text);if(!result.ok)return result;
    for(let i=left;i<count;i++){const r=f.write_str(fill);if(!r.ok)return r;}
    return result;
  }
}
class DebugWord {
  constructor(private value:bigint){}
  fmt(f:unsigned_fmt.Formatter){return unsigned_fmt.number(this.value,f,f.options?.debug_hex);}
}
export function format_word(n:bigint){return new DebugWord(n);}

// The two conversions are performed in order. A failing formatter must
// not receive the separator or second value after the first write fails.
export function write_hex_pair(f:unsigned_fmt.Formatter,pattern:string,a:bigint,b:bigint):unsigned_fmt.Result{
  if(!pattern.startsWith("{:x}")||!pattern.endsWith("{:x}")||pattern.length<8)
    throw TypeError("unsupported hex format");
  const separator=pattern.slice(4,-4);
  const first=f.write_str(u64.check(a).toString(16));
  if(!first.ok)return first;
  if(separator.length){
    const mid=f.write_str(separator);
    if(!mid.ok)return mid;
  }
  return f.write_str(u64.check(b).toString(16));
}
export function format_hex_pair(pattern:string,a:bigint,b:bigint){
  if(!pattern.startsWith("{:x}")||!pattern.endsWith("{:x}")||pattern.length<8)
    throw TypeError("unsupported hex format");
  return u64.check(a).toString(16)+pattern.slice(4,-4)+u64.check(b).toString(16);
}

type WordPair={readonly _0:bigint,readonly _1:bigint};
export function assert_pair_eq(lhs:WordPair,rhs:WordPair){
  if(lhs._0!==rhs._0||lhs._1!==rhs._1)throw Error("assertion failed: pairs differ");
}

export function format_unsigned_hex(pattern:string,n:bigint){
  const match=/^\{:0([1-9][0-9]{0,4})([xX])\}$/.exec(pattern);
  if(!match||Number(match[1])>65535)throw TypeError("unsupported unsigned hex format");
  const text=u128.check(n).toString(16).padStart(Number(match[1]),"0");
  return match[2]==="X"?text.toUpperCase():text;
}
