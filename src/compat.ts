import {$fixed} from "./std-fixed";
import {$rustError} from "./std-checked";
import {rangePanic} from "./std-panic";
export {expect_panic} from "./std-panic";
export {format_str} from "./std-format-str";
export {$String,repeatVec,repeatRows,vecOps,replaceStr,pushIndexed} from "./std-construct";
export {span} from "./host-spans";
import {split_once} from "./host-numbers";
export {is_ascii_alphabetic} from "./host-numbers";
export {AppendVec} from "./filtered-sequence";
export type {IndexVec} from "./collections";
export {Cell,MutableOption,declare_lint_pass,matchesTag,matchesSome,record,BytePos,type Attribute as ParsedAttribute,find_attr,find_crate_attr,record_ne,find_data_attr,has_list_attr,find_list_attr,find_value_attr,$freeze} from "./lint-runtime";
import {Option,None,type $Result} from "./std-checked";
export {Payload} from "./payload-variants";
import {Components,writeNumbers} from "./host-components";
import {formatText} from "./host-token-stream";
export {none,CopyLock as OnceLock} from "./host-components";
export {TokenStream,Span,proc_macro,quote,syn} from "./host-token-stream";
export {Option,None,Some,unwrapOption,black_box,NonZero,assert_eq} from "./std-checked";
export {divInt,remInt,divBig,remBig,shiftCount} from "./std-integer";
// Older incremental outputs still import these from the common runtime.
export {libc,b,cast,index,setIndex,intrinsics,type $const,type $mut} from "./std-c";
// A generic Index implementation can also supply scalar slots at other
// call sites. Narrow this borrow without copying the referenced record.
export function indexRef<T extends object>(item:T):T{
  if(!item||typeof item!=="object")throw TypeError("Index::index expected a borrowed record");
  return item;
}
export {type FlagPairs,FlagSet8,FlagSet16,FlagSet32,matchFlags,parseFlags,schemars,serde} from "./payload-set-runtime";
export { AtomicU32, AtomicU64, Ordering } from "./atomics";
export { default as $displayFloat } from "./display-float";
export {mem} from "./associated-impl-memory";
export {type Hasher,type BuildHasherDefault,type HashMap,type HashSet,type IndexMap,type indexmap,debug_assert_eq,unimplemented} from "./associated-impl-standard";

// Rust char is one Unicode scalar, which can span two UTF-16 code units.
export type char = string;
export type bool = boolean;
declare const strRegion: unique symbol;
export type str<L = unknown> = string & { readonly [strRegion]?: L };
declare const refRegion: unique symbol;
// A shared borrow is a read-only view. Its region is erased at runtime.
export type ref<T,L = unknown> = T extends null|undefined ? T : Readonly<T> & { readonly [refRegion]?: L };
export {Symbol,SessionGlobals,SESSION_GLOBALS} from "./text-symbol";
export {InternStorage} from "./intern-storage";
export {cmp,chars,range,vec,assert_ne,anyIndex} from "./sequence-runtime";
export {Range} from "./collection-ordered";
export {Key as Index} from "./collection-indexed";
export {Line,Lines} from "./text-lines";
export namespace rustc_span {
  export type Symbol=string;
}

// FxIndexSet preserves insertion order. Values from a data-less enum
// are interned by their defining table before becoming Map or Set keys.
export type FxIndexSet<T>=Set<T>;
export namespace rustc_data_structures.fx {
  export type FxHashMap<K,V>=Map<K,V>;
  export type FxIndexSet<T>=Set<T>;
  export const FxHashMap=Map;
  export const FxIndexSet=Set;
}

type WriteResult=Result<void,Error>;
export {FromStr,split_once,ParseIntError,Display,from_fn,debug,debug_option,quoted} from "./host-numbers";
export function match_label<T extends number>(value:T,...arms:[T,string][]){
  for(const [tag,text] of arms)if(tag===value)return text;
  throw Error("unmatched discriminant");
}

// Format the two decimal operands in source order and propagate the first
// failed write. A formatter supplied by the caller can fail on any piece.
export function write_pair(out:fmt.Formatter,pattern:string,left:bigint|number|string,right:bigint|number|string):fmt.Result{
  const parts=pattern.split("{}");
  if(parts.length!==3)throw SyntaxError("expected a decimal pair");
  if(parts[0]){
    const prefix=out.write_str(parts[0]);
    if(!prefix.ok)return prefix;
  }
  const first=out.write_str(String(left));
  if(!first.ok)return first;
  if(parts[1]){
    const middle=out.write_str(parts[1]);
    if(!middle.ok)return middle;
  }
  const second=out.write_str(String(right));
  if(!second.ok||!parts[2])return second;
  return out.write_str(parts[2]);
}

export namespace fmt {
  export type Formatter=Write;
  export interface Display<T> {fmt(self:T,f:Formatter):Result;}
  export type Result=WriteResult;
  export interface Write {
    write_str(value:str):Result;
  }
}

// Blanket ToString for Display. Keep the formatter result, including
// failures returned after a partially written prefix.
export class FmtWriter implements fmt.Write {
  text="";
  readonly #sink:fmt.Write|null;
  constructor(sink:fmt.Write|null=null){this.#sink=sink;}
  write_str(s:string):fmt.Result{
    const writer=this.#sink;
    if(writer!==null)return writer.write_str(s);
    this.text+=s;
    return {ok:true,value:undefined};
  }
}
export abstract class ToString {
  abstract fmt(f:fmt.Formatter):fmt.Result;
  to_string(){
    const f=new FmtWriter(),result=this.fmt(f);
    if(!result.ok)throw result.error;
    return f.text;
  }
}

// The translator checks a literal prefix/suffix and one capture, or two
// adjacent captures. Return the first error before writing any later piece.
export function write(out:fmt.Write,pattern:str,value:u64|str|number,index?:u32,...rest:number[]):fmt.Result {
  if(typeof value==="number")return writeNumbers(out,pattern,index===undefined?[value]:[value,index,...rest]);
  const i=pattern.indexOf("{");
  if(i>0){
    const r=out.write_str(pattern.slice(0,i));
    if(!r.ok)return r;
  }
  const written=out.write_str(String(value));
  if(!written.ok)return written;
  if(index!==undefined)return out.write_str(String(index));
  const end=pattern.indexOf("}")+1;
  if(end<pattern.length)return out.write_str(pattern.slice(end));
  return written;
}

// A single Bun isolate initializes each value once. If the initializer
// throws, later dereferences must fail instead of retrying it.
export class LazyLock<T> {
  #initialize:(()=>T)|undefined;
  #ready=false;
  #value!:T;
  private constructor(initialize:()=>T){this.#initialize=initialize;}
  static new<T>(initialize:()=>T){return new LazyLock(initialize);}
  force():T{
    if(this.#ready)return this.#value;
    const init=this.#initialize;
    if(!init)throw Error("LazyLock instance has previously been poisoned");
    this.#initialize=undefined;
    this.#value=init();
    this.#ready=true;
    return this.#value;
  }
}

// Symbols use string equality, numeric enum discriminants use integer equality.
// Rust insert returns a bool, whereas JS Set.add returns the set itself.
export class FxHashSet<T extends string|number=string> {
  readonly #keys=new Set<T>();
  static default<T extends string|number=string>(){return new FxHashSet<T>();}
  is_empty(){return this.#keys.size===0;}
  contains(key:T){return this.#keys.has(key);}
  remove(key:T){return this.#keys.delete(key);}
  insert(key:T){
    const size=this.#keys.size;
    this.#keys.add(key);
    return this.#keys.size!==size;
  }
}
// Keep static strings unchanged and borrow [T] as a read-only slice.
export type $static<T> = T extends [infer E] ? readonly E[] : T;
export type i8 = number;
export type i16 = number;
export type i32 = number;
export type i64 = bigint;
export type u128 = bigint;
export type i128 = bigint;
export type RangeInclusive<T> = {start:T;last:T};
export const u128 = {
  MAX: (1n<<128n)-1n,
  shift(value:bigint){
    if(value<0n||value>=128n)throw RangeError("invalid u128 shift");
    return BigInt(value);
  },
  wrapping_add(lhs:u128,rhs:u128){return BigInt.asUintN(128,BigInt(lhs)+BigInt(rhs));},
  min(a:u128,b:u128){return BigInt(a)<BigInt(b)?a:b;},
  max(a:u128,b:u128){return BigInt(a)>BigInt(b)?a:b;},
  bytes: 16,
  trailing_zeros(n: u128) {
    if (n < 0n || n > 0xffff_ffff_ffff_ffff_ffff_ffff_ffff_ffffn) throw RangeError("u128 out of range");
    if (n === 0n) return 128;
    let count = 0;
    while ((n & 0xffff_ffffn) === 0n) { n >>= 32n; count += 32; }
    const word = Number(n & 0xffff_ffffn);
    return count + 31 - Math.clz32(word & -word);
  },
  wrapping_sub(lhs: u128, rhs: u128): u128 {
    return BigInt.asUintN(128,BigInt(lhs)-BigInt(rhs));
  },
};
export type f32 = number;
export type f64 = number;
export type u32 = number;
export type c_uint = u32;
export type u64 = bigint;
export type TryInto<T> = T | number;
// Only the checked integer conversion followed by ok().unwrap() is lowered.
class CheckedU64 {
  constructor(private value: TryInto<u64>) {}
  ok() { return this; }
  unwrap(): u64 {
    if (typeof this.value!=="bigint" && !Number.isSafeInteger(this.value)) throw new RangeError("invalid u64");
    return u64.check(BigInt(this.value));
  }
}
export const u64 = {
  wrapping_add(lhs:u64,rhs:u64):u64 {
    return BigInt.asUintN(64,BigInt(lhs)+BigInt(rhs));
  },
  wrapping_mul(lhs:u64,rhs:u64):u64 {
    return BigInt.asUintN(64,BigInt(lhs)*BigInt(rhs));
  },
  MAX:0xffff_ffff_ffff_ffffn,
  is_power_of_two(x: u64): bool { return x > 0n && (x & (x - 1n)) === 0n; },
  check(n:u64):u64 {
    if(typeof n!=="bigint"||n<0n||n>0xffff_ffff_ffff_ffffn)throw RangeError("invalid u64");
    return n;
  },
  try_into(value: TryInto<u64>) { return new CheckedU64(value); },
  checked_add(lhs:u64,rhs:u64):Option<u64>{
    const sum=BigInt(u64.check(lhs))+BigInt(u64.check(rhs));
    return sum>0xffff_ffff_ffff_ffffn?None:sum;
  },
  checked_sub(lhs:u64,rhs:u64):Option<u64>{
    const diff=BigInt(u64.check(lhs))-BigInt(u64.check(rhs));
    return diff<0n?None:diff;
  },
  checked_mul(lhs:u64,rhs:u64):Option<u64>{
    const product=BigInt(u64.check(lhs))*BigInt(u64.check(rhs));
    return product>0xffff_ffff_ffff_ffffn?None:product;
  },
  div_ceil(lhs:u64,rhs:u64):u64 {
    const n=BigInt(u64.check(lhs)),d=BigInt(u64.check(rhs));
    return n/d+(n%d===0n?0n:1n);
  },
  saturating_sub(lhs:u64,rhs:u64):u64 {
    const a=BigInt(u64.check(lhs)),b=BigInt(u64.check(rhs));
    return a>b?a-b:0n;
  },
  is_multiple_of(lhs:u64,rhs:u64):bool {
    if(typeof lhs!=="bigint"||typeof rhs!=="bigint")throw TypeError("expected u64");
    u64.check(lhs);
    u64.check(rhs);
    return rhs===0n?lhs===0n:lhs%rhs===0n;
  },
};
export type u8 = number;

// An impl-style bitflags value keeps every bit, including unknown bits.
// The original macro checks the subset in the unsigned storage type.
class BitFlags<Name extends string> {
  declare private readonly name: Name;
  constructor(private readonly bits:number,width:8|16|32){
    if(!Number.isInteger(bits)||bits<0||bits>=2**width)throw RangeError("flag bits out of range");
  }
  contains(mask:number){return ((this.bits & mask) >>> 0)===mask;}
}
export class BitFlags8<Name extends string> extends BitFlags<Name> {
  constructor(bits:u8){super(bits,8);}
}
export class BitFlags16<Name extends string> extends BitFlags<Name> {
  constructor(bits:u16){super(bits,16);}
}
export class BitFlags32<Name extends string> extends BitFlags<Name> {
  constructor(bits:u32){super(bits,32);}
}

class CheckedU8 {
  constructor(private readonly value:u64){}
  unwrap():u8{
    const n=Number(u64.check(this.value));
    if(n>255)throw RangeError("u8 conversion failed");
    return n;
  }
}
export const u8 = {
  wrapping_add(left:u8,right:u8):u8{return (left+right)&0xff;},
  from(value:bool):u8{return Number(value);},
  try_from(value:u64){return new CheckedU8(value);},
};
export {lookup,match2,matchEnum} from "./enum-match";
export {type ident,type expr,extra} from "./host-fragments";
export {ControlFlow} from "./collection-traversal";
export type static_str=str<"static">;
export type u16 = number;
export type usize = number;
class CheckedUsize {
  constructor(private readonly value:u64){}
  unwrap():usize {
    const n=Number(u64.check(this.value));
    if(!Number.isSafeInteger(n))throw RangeError("usize exceeds the exact JS integer range");
    return n;
  }
}
export const usize={
  from(value:u8|u16|u32):usize{return value;},
  // The sentinel bounds lengths of JS-resident slices. Arithmetic and
  // storage at machine width use the bigint host API.
  MAX:Number.MAX_SAFE_INTEGER,
  abs_diff(a:usize,b:usize){return Math.abs(a-b);},
  div_ceil(a:usize,b:usize){return Math.ceil(a/b);},
  try_into(value:u64){return new CheckedUsize(value);},
  saturating_sub(value:usize,amount:usize):usize {
    if(!Number.isSafeInteger(value)||!Number.isSafeInteger(amount)||value<0||amount<0)
      throw RangeError("invalid usize");
    return value<amount?0:value-amount;
  },
};
export function panic(message:string):never;
export function panic(message:string,value:object):never;
export function panic(message:string,left:u64,right:u64):never;
export function panic(message:string,left?:u64|object,right?:u64):never{
  if(typeof left==="object")throw $rustError(message.replace("{self:?}",payloadField(left)));
  if(left===undefined||right===undefined)throw $rustError(message);
  const parts=message.split("{}");
  if(parts.length!==3)throw Error("invalid panic arguments");
  throw $rustError(parts[0]+left+parts[1]+right+parts[2]);
}
export type isize = number;

// A JS number has no Rust integer width or floating-point precision tag.
// The prototype accepts safe integers and uses f64 precision for floats.
declare global {
  interface Number {
    pow(exp:u32):number;
    powi(exp:i32):f64;
    powf(exp:f64):f64;
  }
}

function integerPower(base:number,exp:u32):number {
  if (!Number.isSafeInteger(base) || typeof exp!=="number" ||
      !Number.isInteger(exp) || exp<0 || exp>0xffff_ffff)
    throw new RangeError("expected integer.pow(u32)");
  const result=Math.pow(base,exp);
  if (!Number.isSafeInteger(result)) throw new RangeError("integer power exceeds safe range");
  return result===0 ? 0 : result;
}

function floatPowerInt(base:f64,exp:i32):f64 {
  if (typeof exp!=="number" || !Number.isInteger(exp) || exp< -0x8000_0000 || exp>0x7fff_ffff)
    throw new RangeError("expected float.powi(i32)");
  return Math.pow(base,exp);
}

function floatPower(base:f64,exp:f64):f64 {
  if (typeof exp!=="number") throw new TypeError("expected float.powf(float)");
  // Rust's powf returns 1 for 1^NaN and for (-1)^(±infinity).
  if (base===1 || (base===-1 && (exp===Infinity || exp===-Infinity))) return 1;
  return Math.pow(base,exp);
}

function i32Power(base:i32,exp:u32):i32 {
  if (base< -0x8000_0000 || base>0x7fff_ffff) throw new RangeError("expected i32 base");
  const result=integerPower(base,exp);
  if (result< -0x8000_0000 || result>0x7fff_ffff) throw new RangeError("i32 power overflow");
  return result;
}

// AOT can resolve these calls statically and eliminate the short-lived
// receivers. The prototype methods below share the same calculations.
export function i32(value:i32) {
  return {value,pow(exp:u32) { return i32Power(this.value,exp); }};
}

export function f64(value:f64) {
  return {value,
    powi(exp:i32) { return floatPowerInt(this.value,exp); },
    powf(exp:f64) { return floatPower(this.value,exp); },
  };
}

export function f32(value:f32) {
  return {value:Math.fround(value),
    powi(exp:i32) { return Math.fround(floatPowerInt(this.value,exp)); },
    powf(exp:f32) { return Math.fround(floatPower(this.value,Math.fround(exp))); },
  };
}

// Keep the keys literal so Bun AOT can check each addition. Never override
// a native or third-party method, or require the host to allow extensions.
if (Object.isExtensible(Number.prototype)) {
  if (!Reflect.has(Number.prototype,"pow"))
    Object.defineProperty(Number.prototype,"pow",{
      value:function pow(this:number,exp:u32) {
        return integerPower(Number.prototype.valueOf.call(this),exp);
      },writable:true,configurable:true,
    });
  if (!Reflect.has(Number.prototype,"powi"))
    Object.defineProperty(Number.prototype,"powi",{
      value:function powi(this:number,exp:i32) {
        return floatPowerInt(Number.prototype.valueOf.call(this),exp);
      },writable:true,configurable:true,
    });
  if (!Reflect.has(Number.prototype,"powf"))
    Object.defineProperty(Number.prototype,"powf",{
      value:function powf(this:number,exp:f64) {
        return floatPower(Number.prototype.valueOf.call(this),exp);
      },writable:true,configurable:true,
    });
}

// Named slots keep unlike tuple elements separate in Bun Native AOT.
// A boxed pair and a tuple variant have separate constructors to keep
// numeric discriminants out of the boxed record slots in native AOT.
// Structural types also accept equivalent records supplied by a caller.
export type Pair<A,B> = { readonly first:A; readonly second:B };
export const Pair=class<A,B>{constructor(readonly first:A,readonly second:B){}};
export class EnumTriple<A,B,C>{constructor(public first:A,public second:B,public third:C){}}
export type EnumPair<A,B>={first:A;second:B};
export const EnumPair=class<A,B>{constructor(public first:A,public second:B){}};
// Multiple arguments sharing N must not infer a union of different lengths.
type SingleLength<N,All=N> = N extends unknown ? [All] extends [N] ? unknown : never : never;
// A tuple context lets TS infer the literal length even for [].
export type Fixed<T,N extends usize> = (readonly [] | readonly [T, ...T[]])
  & { readonly length:N } & (number extends N ? never : unknown) & SingleLength<N>;

// Borrowed field pointers support identity comparison only. The pointee
// itself is a distinct object per storage location, never a JS number.
declare const pointee:unique symbol;
export type const_ptr<T> = object & { readonly [pointee]?: T };
export function assert_slice_eq(a:readonly number[],b:readonly number[]){
  if(!Bun.deepEquals(a,b))throw Error("assertion failed: slices differ");
}

export class Flags {
  static contains(flags:number,other:number):boolean {
    return (flags & other)===other;
  }
}

// Format diagnostic arguments only on the failure path. Preserve scalar bigint
// precision and keep a cyclic backend object from masking the assertion.
function debugValue(value:unknown):string {
  if (typeof value!=="object" || value===null) return String(value);
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return "[circular or non-serializable value]";
  }
}

export function assert(condition:boolean,message="assertion failed",...debug:[]|[unknown,unknown]):void {
  if (condition) return;
  if (debug.length) {
    let i=0;
    message=message.replace(/\{\w*:\?\}/g,()=>debugValue(debug[i++]));
  }
  return rangePanic(message);
}

export function panic_pair(message:string,value:object,context:object){
  assert(false,message,value,context);
}
export function u32(value:number):u32 {
  assert(Number.isInteger(value) && value>=0 && value<=0xffff_ffff);
  return value;
}
export function u16(value:number):u16 {
  assert(value<=0xffff);
  return u32(value);
}
// Boxed values keep their JS representation. A dyn Any requires narrowing.
export type Box<T> = T;
export const Box = { new<T>(value:T):Box<T> { return value; } };
export type Any = unknown;
export function then_lazy<T extends {}>(test:bool,fn:()=>T):Option<T>{return test?fn():None;}
export function then_some<T extends {}>(test:bool,value:T):Option<T>{ return test?value:None; }
// The translator supplies only explicitly configured build-time values.
// A later change to the environment must not affect a compiled module.
export function option_env(_name:string,configured?:str):Option<str> {
  return configured??null;
}
// The caller only needs the success value or a presence check.
// An absent key can also resolve to an inherited Object member.
export const env = {
  var(key: str): str | undefined {
    const value = Reflect.get(Bun.env, key);
    return typeof value === "string" ? value : undefined;
  },
};
// Immutable borrows use the original string or readonly slice. Mutation
// through Cow::to_mut requires a distinct adapter and is not emitted here.
export type Cow<T> = T;
export const Cow = {
  into_owned(value:Cow<string>):string { return value; },
  Owned<T>(value:T):Cow<T> { return value; },
  Borrowed<T>(value:T):Cow<T> { return value; },
  from(value:str):Cow<str> { return value; },
};
export function concat(...parts:str[]):str { return parts.join(""); }
// Rust evaluates the explicit fields first, then the update base.
export function update<T extends object>(fields:Partial<T>,base:T):T {
  return {...base,...fields};
}
export {BTreeMap,compare as cmp_key,cmp_ordinals,equal_strings} from "./ordered-map";
declare const mutRegion: unique symbol;
export type mut<T,L = unknown> = { value:T; readonly [mutRegion]?: L };
export type Vec<T> = T[];
// Shared Rust slice inputs have a fixed length and pure indexing. Zipping
// these slices ends at the shorter side and preserves both borrowed values.
export const sliceIter={
  zip<A,B>(a:readonly A[],b:readonly B[]){
    const n=Math.min(a.length,b.length),pairs:[A,B][]=[];
    for(let i=0;i<n;i++)pairs.push([a[i],b[i]]);
    return pairs;
  }
};
// Read the backing vector without copying. Option's nullable
// representation is used only when the element type is non-nullable.
class SliceIter<T extends {}> {
  private index=0;
  constructor(private readonly items:readonly T[]){}
  // Emitted for Copy payloads represented by primitives or shared handles.
  copied(){return this;}
  take_while(keep:(value:T)=>boolean){
    const source=this;
    let done=false;
    return {
      position(test:(value:T)=>boolean):number|null {
        if(done)return null;
        const index=source.positionWhile(keep,test);
        done=index===null;
        return index;
      }
    };
  }
  // Pass both predicates directly into the consuming loop, so native AOT
  // can specialize it per call site even for two different take_while arms.
  private positionWhile(keep:(value:T)=>boolean,test:(value:T)=>boolean){
    for(let i=0;;i++){
      const value=this.next();
      if(value===null||!keep(value))return null;
      if(test(value))return i;
    }
  }
  next():T|null {
    if(this.index>=this.items.length)return null;
    const value=this.items[this.index++];
    if(value==null)throw TypeError("invalid slice element");
    return value;
  }
  all(test:(value:T)=>boolean){
    for(let value=this.next();value!==null;value=this.next())if(!test(value))return false;
    return true;
  }
  any(test:(value:T)=>boolean){
    for(let value=this.next();value!==null;value=this.next())if(test(value))return true;
    return false;
  }
}

class VecSlice<T extends {}> {
  constructor(private readonly items:readonly T[]){}
  len():usize {return this.items.length;}
  iter(){return new SliceIter(this.items);}
  into_iter(){return this.iter();}
  last(){return this.items.length?this.get(this.items.length-1):Option<T>(null);}
  get(index:usize){
    if(!Number.isSafeInteger(index)||index<0)throw RangeError("invalid vector index");
    if(index>=this.items.length)return Option<T>(null);
    const item=this.items[index];
    if(item==null)throw TypeError("invalid slice element");
    return Option<T>(item);
  }
}
export const Vec = {
  // A fresh borrowed slice consumed immediately by Vec.extend. Other
  // adapters and cursors which can escape need a stateful iterator.
  iter<T>(items:readonly T[]){
    if(!Array.isArray(items))throw TypeError("expected slice");
    return {copied:()=>Array<T>().concat(items)};
  },
  as_slice<T extends {}>(items:Vec<T>){
    if(!Array.isArray(items))throw TypeError("expected vector");
    return new VecSlice(items);
  },
  // Preserve the destination identity without an unbounded argument list.
  extend<T>(values:Vec<T>,extra:readonly T[]){
    Vec.extend_from_slice(values,extra);
  },
  extend_from_slice<T>(values:Vec<T>,extra:readonly T[]){
    if(!Array.isArray(values))throw TypeError("expected vector");
    for(const item of extra)values.push(item);
  },
  Box: class<T> {
    constructor(public v: Vec<T>) {}
    map<U>(ctor: new (values: Vec<T>) => U, copy: (item: T) => T): U {
      // A separate output array keeps the element type visible to Bun AOT.
      const values: Vec<T> = [];
      for (const item of this.v) values.push(copy(item));
      return new ctor(values);
    }
  },
  new<T>(): Vec<T> { return []; },
  with_capacity<T>(size: usize): Vec<T> {
    // JS arrays have no reserve operation. Setting length would insert holes.
    if (!Number.isInteger(size) || size < 0 || size > 0xffffffff) throw new RangeError("invalid Vec capacity");
    return [];
  },
};
export type Result<T,E> = $Result<T,E>;
// A separate allocation site for a second concrete Ok payload. Bun AOT
// can otherwise merge unrelated records returned from two parse methods.
export class OkValue<T> {
  readonly ok=true;
  constructor(readonly value:T){}
}
export function Ok<T>(value:T):Result<T,never> { return {ok:true,value}; }
export function Err<E>(error:E):Result<never,E> { return {ok:false,error}; }
export function unwrap<T,E>(result:Result<T,E>):T {
  if(result.ok)return result.value;
  // Only scalar-payload errors are emitted here. Keep the payload (even
  // bigint) without exposing the record's storage to an external caller.
  throw new Error("called Result::unwrap() on an Err value",{cause:structuredClone(result.error)});
}

// The remaining count follows the source, including partial consumption.
// Like Option<T>, these adapters reserve null for the end of iteration.
export interface ExactSizeIterator<T extends {} = {}> extends Iterable<T> {
  len(): usize;
  next(): Option<T>;
  map<U extends {}>(fn:(item:T)=>U): ExactSizeIterator<U>;
}

export class ArrayIter<T extends {}> implements ExactSizeIterator<T> {
  private offset=0;
  constructor(private readonly items:readonly T[]) {}
  len() { return this.items.length-this.offset; }
  next() { return this.len() ? this.items[this.offset++] : null; }
  map<U extends {}>(fn:(item:T)=>U): ExactSizeIterator<U> { return new Mapped(this,fn); }
  *[Symbol.iterator](): IterableIterator<T> {
    for (let item=this.next();item!==null;item=this.next()) yield item;
  }
}

class Mapped<T extends {},U extends {}> implements ExactSizeIterator<U> {
  constructor(private readonly input:ExactSizeIterator<T>,private readonly fn:(item:T)=>U) {}
  len() { return this.input.len(); }
  next() {
    const item=this.input.next();
    return item===null ? null : this.fn(item);
  }
  map<V extends {}>(fn:(item:U)=>V): ExactSizeIterator<V> { return new Mapped(this,fn); }
  *[Symbol.iterator](): IterableIterator<U> {
    for (let item=this.next();item!==null;item=this.next()) yield item;
  }
}

// A collected vector owns its elements. into_iter() takes that storage
// once, so rev() can traverse it backwards without affecting aliases.
class CollectedIter<T> {
  constructor(private readonly items:T[]) {}
  *rev(){for(let i=this.items.length;i>0;)yield this.items[--i];}
}
class CollectedVec<T> {
  private moved=false;
  constructor(private readonly items:T[]) {}
  last():Option<T>{
    if(this.moved)throw ReferenceError("moved vector");
    return this.items.length?this.items[this.items.length-1]:null;
  }
  into_iter(){
    if(this.moved)throw ReferenceError("moved vector");
    this.moved=true;
    return new CollectedIter(this.items);
  }
}

// Rust callers expect Option<T> from next(). JS for-of uses a separate adapter.
export class FromFn<T> {
  constructor(private readonly produce: () => Option<T>) {}

  next(): Option<T> {
    return this.produce();
  }

  collect(){
    const items:T[]=[];
    for(let item=this.next();item!==null;item=this.next())items.push(item);
    return new CollectedVec(items);
  }

  *[Symbol.iterator](): IterableIterator<T> {
    for (let value = this.next(); value !== null; value = this.next()) yield value;
  }
}

export {BufferString} from "./buffer-string";
import {Zipped} from "./zip";
import {from_utf8} from "./std-utf8";
export {Utf8Error,as_u8,ByteInputs,cmp_str} from "./std-utf8";
export const std = {
  mem: {
    // The caller borrows a field, so preserve both the read and the write at that site.
    replace<T>(get:()=>T, set:(value:T)=>void, value:T){
      const previous=get();
      set(value);
      return previous;
    },
  },
  process: {abort():never { return process.abort(); }},
  str: {from_utf8},
  iter: {
    zip<A,B>(left:readonly A[],right:readonly B[]){
      return new Zipped(left,right);
    },
    from_fn<T>(produce: () => Option<T>): FromFn<T> {
      return new FromFn(produce);
    },
  },
  env,
};

export type Tagged<Ids, Fields extends Record<keyof Ids, object>> = {
  [K in keyof Ids]: { tag: Ids[K] } & Fields[K]
}[keyof Ids];

// This marker exists only in the type system. Every tag is a number at runtime.
declare const payload: unique symbol;
export type Tag<N extends number, Fields> = N & { readonly [payload]: Fields };
type Value<T> = T extends Tag<infer N, infer Fields> ? { tag: N } & Fields :
  T extends (...args: never[]) => infer V ? V : T;
export type Variant<T> = Value<T[keyof T]>;
export type FmtVariant<T> = Variant<Omit<T,"display">>;
// Keep both tuple positions visible to native Bun. A method receiver has
// a separate, object-only slot so integer fields never reach a method call.
export function variant<const N extends number>(tag:N){
  return <T>(v0:T)=>({tag,v0,v1:undefined,input:undefined} as const);
}
// A family of single-field variants has no second tuple slot. Keep its
// payload separate from the heterogeneous pairs used by attribute data.
export function single<const N extends number>(tag:N){
  return <T>(v0:T)=>({tag,v0,input:undefined} as const);
}
// Vector-bearing records never store tuple scalars. Omitting the absent
// slots keeps their payload separate from tuple variants in Native AOT.
export function fields<const N extends number>(tag:N){
  return <T extends object>(v0:T)=>({tag,v0} as const);
}
// A lone named payload in a numeric enum has no second field. Keep
// that position explicitly absent to distinguish it from the general
// {tag, v0} and tuple layouts when both occur in one native caller.
export function recordFields<const N extends number>(tag:N){
  return <T extends object>(v0:T)=>({tag,v0,v1:undefined} as const);
}
export function taggedPair<const N extends number>(tag:N){
  return <A,B>(v0:A,v1:B)=>({tag,v0,v1,input:undefined} as const);
}
// Absent tuple properties read as undefined. Keep the alternatives exclusive.
type Keys<T> = T extends unknown ? keyof T : never;
type Exclusive<T, K extends PropertyKey = Keys<T>> =
  T extends object ? T & Partial<Record<Exclude<K, keyof T>, never>> : never;
export type Match<T> = Exclusive<Variant<T>>;

// Method receivers use a tagged object for every variant, including units.
// Excluding the other variants' fields also keeps their shapes visible to AOT.
type EnumCase<T> = T extends Tag<infer N, infer F> ? {tag:N} & F : {tag:T};
export abstract class Enum<T extends Record<string, number>> {
  constructor(readonly value: Readonly<Exclusive<EnumCase<T[keyof T]>>>) {}
  matches(...patterns:T[keyof T][]): bool {
    const tags: readonly number[]=patterns;
    return tags.includes(this.value.tag);
  }
}

export const iter={
  once<T>(value:T){return [value];},
  chain<T>(first:readonly T[],tail:readonly T[]){
    return first.concat(tail);
  },
};
export function matchOne<A extends number,R extends number>(arms:readonly [NoInfer<A>,R][],fallback:(a:A)=>never) {
  const values=new Map(arms);
  return (a:A):R=>values.get(a) ?? fallback(a);
}

export function matchPair<A extends number,B extends number,R extends number>(
  arms:readonly [NoInfer<A>,NoInfer<B>|null,R][],fallback:(a:A,b:B)=>never) {
  const wildcards=new Map<A,R>(),rows=new Map<A,Map<B,R>>();
  for (const [a,b,value] of arms) {
    if (b===null) wildcards.set(a,value);
    else {
      const row=rows.get(a) ?? new Map<B,R>();
      row.set(b,value);
      rows.set(a,row);
    }
  }
  return (a:A,b:B):R=>wildcards.get(a) ?? rows.get(a)?.get(b) ?? fallback(a,b);
}

export {units,nestedTag,pairs,select} from "./pattern-pairs";
export function bug(message:string,debug?:string):never;
export function bug(message:string,first:object,second:object):never;
export function bug(message:string,debug?:string|object,other?:object):never {
  if(typeof debug==="object"){
    const p=message.split("{:?}");
    throw Error(p[0]+debugValue(debug)+p[1]+debugValue(other)+p[2]);
  }
  throw new Error(debug===undefined ? message : message.replace(/\{(?::\?)?\}/u,()=>debug));
}

export class Chars {
  constructor(
    private readonly text: str,
    private offset = 0,
    private bytes = Number(Buffer.byteLength(text)),
  ) {}

  clone(): Chars {
    return new Chars(this.text, this.offset, this.bytes);
  }

  as_str(): str { return this.text.slice(this.offset); }
  utf16_offset(): usize { return this.offset; }
  len(): usize { return this.bytes; }
  next_or(fallback: char): char { return this.next() ?? fallback; }

  advance_bytes(index:usize): void {
    const remaining=this.bytes-index;
    if (!Number.isSafeInteger(index) || remaining<0 || index<0)
      throw new RangeError("UTF-8 offset out of bounds");
    if (this.bytes===this.text.length-this.offset) {
      this.bytes=remaining;
      this.offset+=index;
      return;
    }
    while (this.len()>remaining) this.next();
    if (this.len()!==remaining) throw new RangeError("Invalid UTF-8 boundary");
  }

  as_str_from(index:usize): Str {
    const cursor=this.clone();
    cursor.advance_bytes(index);
    return new Str(cursor.as_str(),cursor.len());
  }

  next(): char | null {
    const scalar = this.text.codePointAt(this.offset);
    if (scalar === undefined) return null;
    this.bytes -= scalar <= 0x7f ? 1 : scalar <= 0x7ff ? 2 : scalar <= 0xffff ? 3 : 4;
    this.offset += scalar > 0xffff ? 2 : 1;
    return String.fromCodePoint(scalar);
  }

  flat_map(f:(c:char)=>readonly char[]) {
    let out="";
    for(let c=this.next();c!==null;c=this.next())out+=f(c).join("");
    return {collect(){return out;}};
  }

  take_while(predicate:(c:char)=>bool){
    // Peek no further than the first mismatching Unicode scalar. Rust
    // consumes that scalar but excludes it from the collected string.
    const cursor=this;
    return {collect(){
      const start=cursor.offset;
      let end=start;
      for(let c=cursor.next();c!==null&&predicate(c);c=cursor.next())end=cursor.offset;
      return cursor.text.slice(start,end);
    }};
  }

  all(predicate: (c: char) => bool): bool {
    // Stop at the first failure, leaving any remaining scalars available.
    for (let c = this.next(); c !== null; c = this.next()) {
      if (!predicate(c)) return false;
    }
    return true;
  }
}

export {str as as_str};
class Str {
  constructor(private readonly text: str, private readonly bytes?:number) {}

  to_lowercase(){return this.text.toLowerCase();}
  split_once(pattern:string){return split_once(this.text,pattern);}
  strip_prefix(prefix:string){return Option(this.text.startsWith(prefix)?this.text.slice(prefix.length):null);}
  // Fuse strip_prefix(...).expect(...) without exposing a temporary Option.
  strip_prefix_expect(prefix:string,message:string){
    if(!this.text.startsWith(prefix))throw Error(message);
    return this.text.slice(prefix.length);
  }
  contains(pattern:string){return this.text.includes(pattern);}
  is_empty(): bool { return this.text.length === 0; }
  as_bytes(): Buffer { return Buffer.from(this.text); }
  split(pattern:string){return new Components(this.text,Number.MAX_SAFE_INTEGER,pattern);}
  splitn(limit:number,pattern:string){return new Components(this.text,limit,pattern);}
  as_bytes_view(): Utf8Bytes { return new Utf8Bytes(this.text); }
  // Fuse Rust as_bytes().len() without allocating a temporary Buffer.
  as_bytes_len(): usize { return this.len(); }
  len(): usize { return this.bytes ?? Buffer.byteLength(this.text); }

  chars(): Chars {
    return new Chars(this.text,0,this.len());
  }

  find(predicate:ReturnType<typeof is_digit>,expected=true):Option<usize> {
    const it=this.chars(),bytes=it.len();
    while(it.len()){
      const offset=bytes-it.len();
      if(predicate(it.next()!)===expected)return offset;
    }
    return None;
  }
}

export function str(text: str, byteOffset: usize = 0): Str {
  if (byteOffset === 0) return new Str(text);
  return new Chars(text).as_str_from(byteOffset);
}

// Rust accepts ASCII digits and letters in either case up to radix 36.
export function to_digit(c:char,radix:u32):Option<u32>{
  if(!Number.isInteger(radix)||radix<2||radix>36)rangePanic("radix must lie in [2, 36]");
  if(c.length!==1)return None;
  const n=c.charCodeAt(0),lower=n|32;
  const digit=n>=48&&n<=57?n-48:lower>=97&&lower<=122?lower-87:36;
  return digit<radix?digit:None;
}
// Do not validate the radix before the predicate is actually invoked.
export function is_digit(radix:u32) {
  return (c:char):bool=>to_digit(c,radix)!==None;
}

// Literal arms have no side effects. Preserve first-match ordering and
// leave a diverging catch-all in the caller's control flow.
export function matchScalar<K extends string|number|bigint|boolean>(value:K,...arms:[K,number][]):Option<number>{
  for(const [key,result] of arms)if(key===value)return result;
  return None;
}
export function charTest(include:boolean,...values:char[]){
  return (c:char)=>values.includes(c)===include;
}

// Rust String::insert uses byte positions. Slice JS strings only after
// reaching an exact Unicode scalar boundary, including supplementary planes.
export function insert(s:str,index:usize,c:char):str {
  if(!c.isWellFormed()||c.length!==(c.codePointAt(0)!>0xffff?2:1))throw RangeError("invalid insertion");
  const it=new Chars(s);
  it.advance_bytes(index);
  const at=it.utf16_offset();
  return s.slice(0,at)+c+s.slice(at);
}

// A single checked integer capture or fixed-precision f64 capture.
export function format(pattern:str,value:number|string,second?:string):str {
  if(typeof value==="string")return formatText(pattern,value,second);
  const dot=pattern.indexOf(":.");
  if(dot<0){
    if(!Number.isSafeInteger(value))throw RangeError("integer outside the safe range");
    return String(value);
  }
  const precision=Number(pattern.slice(dot+2,-1));
  return $fixed(value,precision);
}

// Searching for an ASCII delimiter never needs a copy of the whole remaining
// input. A non-ASCII byte may occur inside a scalar, so search UTF-8 directly.
class Utf8Bytes {
  constructor(readonly text:string) {}
  indexOf(byte:u8):number {
    if (byte>=128) {
      const bytes=TextEncoder.prototype.encode.call(new TextEncoder(),this.text);
      return Uint8Array.prototype.indexOf.call(bytes,byte);
    }
    const index=this.text.indexOf(String.fromCharCode(byte));
    return index<0 ? -1 : Buffer.byteLength(this.text.slice(0,index));
  }
}

export const memchr = {
  memchr(byte: u8, data: Buffer|Utf8Bytes): Option<usize> {
    const index = data.indexOf(byte);
    return index < 0 ? null : index;
  },
};

export function match<T, U>(value: Option<T>, arms: { Some: (item: T) => U; None: () => U }): U {
  return value === null ? arms.None() : arms.Some(value);
}

const start = /^\p{XID_Start}$/u;
const continuation = /^\p{XID_Continue}$/u;

export function is_ascii_digit(c: char): bool { return c >= "0" && c <= "9"; }

export const unicode_ident = {
  is_xid_start(c: char): bool {
    return start.test(c);
  },
  is_xid_continue(c: char): bool {
    return continuation.test(c);
  },
};

const emoji = /^\p{Emoji}$/u;
export const UnicodeEmoji = {
  is_emoji_char(c:char):bool {
    return emoji.test(c);
  },
};
export const unicode_properties = {UnicodeEmoji};

// Only emitted for slices proven in bounds by UTF-8 leading-byte checks.
export function slice(bytes:Buffer,start:number,end?:number):Buffer {
  return Buffer.prototype.subarray.call(bytes,start,end) as Buffer;
}

export function match3(bytes:Buffer,second:number,min:number,max:number):boolean {
  return bytes.length===3 && bytes[1]===second && bytes[2]>=min && bytes[2]<=max;
}

// Only used for boolean-valued loops. null means continue.
export function loop(body:()=>boolean|null):boolean {
  while (true) {
    const result=body();
    if (result!==null) return result;
  }
}

export function debug_assert(condition: bool, message = "Rust debug assertion failed"): void {
  if (!condition) throw $rustError(message);
}

export function unreachable(message?: string, debug?: number, names?: Record<number,string>): never {
  if(names&&debug!==undefined&&message)message=debugTag(message,debug,names);
  throw $rustError("internal error: entered unreachable code" + (message === undefined ? "" : ": " + message));
}

// Keep the reverse enum lookup in the diagnostic branch. Inlining this
// enumeration exposes unrelated MIR receivers to Native's dynamic path.
function debugTag(message:string,debug:number,names:Record<number,string>){
  for(const [key,name] of Object.entries(names))if(key===String(debug))return message.replace("{:?}",name);
  return message;
}

// Build once at module initialization. Calls use numeric discriminants.
export function cases<E extends Record<string,string|number>, T extends boolean|string|number>(variants:E, arms:Record<string,T>):(self:Extract<E[keyof E],number>)=>T {
  return enumEntries(Object.entries(variants),arms);
}
export function enumEntries<K extends number,T extends boolean|string|number>(variants:[string,string|K][], arms:Record<string,T>){
  const table=new Map<number,T>();
  const ids=new Map(variants);
  for (const [pattern,value] of Object.entries(arms)) {
    for (const name of String(pattern).split("|")) {
      const key=ids.get(String(name));
      if (typeof key!=="number" || table.has(key)) throw new Error("invalid enum pattern");
      table.set(key,value);
    }
  }
  return (self:K):T=>{
    const value=table.get(self);
    if (value===undefined) throw new RangeError("unknown enum variant");
    return value;
  };
}

// Qualified patterns already carry their numeric discriminants. Index the
// nested arrays directly so native Bun can prove the reads at module load.
export function arms<K extends number,T extends boolean|string|number>(patterns:readonly [readonly K[],T][]) {
  const table=new Map<K,T>();
  for (let i=0;i<patterns.length;i++) {
    const pair=patterns[i];
    for (let j=0;j<pair[0].length;j++) table.set(pair[0][j],pair[1]);
  }
  return (self:K):T=>{
    const value=table.get(self);
    if (value===undefined) throw new RangeError("unknown enum variant");
    return value;
  };
}

// Arc<[u8]> shares the same storage. JS keeps it alive for every holder.
export type Arc<T extends [u8]> = T extends [u8] ? Uint8Array : never;
export const Arc = {
  clone(value: Uint8Array): Uint8Array { return value; }
};

// The translator verifies every field before emitting a record literal.
export abstract class Struct {
  protected constructor(fields: object) {
    Object.assign(this, fields);
  }
}

// Only for verified enums with numeric units and one string constructor.
// A wildcard matches any payload without constructing a comparison object.
type StringVariant = { tag: number; v: string } | { tag: number; v0: string };
export function matches(value: number | StringVariant, ...patterns: (number | ((v: string) => StringVariant))[]): boolean;
export function matches(value: number | {tag:number}, ...patterns: number[]): boolean;
export function matches(value: number | {tag:number}, ...patterns: (number | ((v: string) => StringVariant))[]): boolean {
  for (const pattern of patterns) {
    if (typeof pattern === "function" ? typeof value === "object" : value === pattern) return true;
  }
  return false;
}

// Tuple patterns retain a separate set of alternatives for each column.
// An Option uses null for None. Only an actual mixed payload can match its
// constructor wildcard, and checking the wildcard never calls the function.
type EnumSlot=number | StringVariant | null;
type EnumAlternative=number | ((v:string)=>StringVariant) | null;
function testCase(value:EnumSlot,pattern:EnumAlternative){
  if(typeof pattern==="function")return value!==null&&typeof value==="object";
  if(pattern===null)return value===null;
  return typeof value==="number"&&value===pattern;
}
export function matches_tuple(value:readonly EnumSlot[],...rows:EnumAlternative[][][]){
  next:for(const row of rows){
    if(row.length!==value.length)continue;
    for(let i=0;i<row.length;i++){
      const slot=value[i];
      let matched=false;
      for(const test of row[i])if(testCase(slot,test)){matched=true;break;}
      if(!matched)continue next;
    }
    return true;
  }
  return false;
}

// Keep methods returning another member of the same set separate from
// methods producing a value. Mixing both loses their object shapes in AOT.
export function opt<A extends unknown[],R>(fn:(id:string,...args:A)=>R):(id:string)=>(...args:A)=>R;
export function opt<F extends (...args:never[])=>unknown>(fn:null):(id:string)=>(...args:Parameters<F>)=>null;
export function opt<F extends (...args:never[])=>unknown>(fn:null|((id:string,...args:Parameters<F>)=>ReturnType<F>)){
  return (id:string)=>(...args:Parameters<F>)=>fn?fn(id,...args):None;
}

type Keyed<A extends unknown[],R>={
  value:R;
  unary:(id:string,...args:A)=>R;
  binary:(id:string,...args:A)=>R;
  guard:(id:string,...args:A)=>R;
  branch:(id:string,...args:A)=>R;
};
type OneOf<T>={[K in keyof T]: Pick<T,K> & Partial<Record<Exclude<keyof T,K>,never>>}[keyof T];

export function fixed<F extends (...args: never[]) => unknown>(value:ReturnType<F>){
  return keyed<Parameters<F>,ReturnType<F>>({value});
}

// One closure shape for every receiver, with separate call sites for
// unary/binary methods and their guarded counterparts.
export function keyed<A extends unknown[],R>(cases:OneOf<Keyed<A,R>>){
  const {binary,unary,branch,guard,value}=cases;
  return (id:string)=>(...args:A)=>binary ? binary(id,...args) : unary ? unary(id,...args) :
    branch ? branch(id,...args) : guard ? guard(id,...args) : value!;
}

// Numeric discriminants, booleans and strings cannot alias in a Map.
export function matchTable<F extends (...args: never[]) => readonly unknown[], T extends ReturnType<F> = ReturnType<F>>(
  data:Record<string,T>, tests:[string|string[],Parameters<F>[0]|boolean,T][]=[],message?:string,
){
  const tables=new Map(Object.entries(data));
  return function(id:string){
    const base=tables.get(id)??tables.get("_");
    const rows=[...(base??[])];
    const lookup=new Map<Parameters<F>[0]|boolean,T>();
    for(const [key,k,v] of tests)if(key===id||Array.isArray(key)&&key.includes(id))lookup.set(k,[...v] as T);
    return (a:Parameters<F>[0],e=false)=>{
      const hit=lookup.get(a)??lookup.get(e);
      if(!hit&&!base)unreachable(message);
      return (hit??rows) as T;
    };
  };
}
// Tuple variants also have a value-level constructor. Their shape matches
// the positional union used in type-only imports.
// Store constructor identities without extra properties on the tuple or its factory.
const tags = new WeakMap<Function,string>();
export function tuple<const K extends string>(tag:K){
  const build=<T extends unknown[]>(...fields:T):[K,...T]=>[tag,...fields];
  tags.set(build,tag);
  return build;
}

// A macro can produce many functions from a single closure. Give each
// function its own Rust identifier for traces, just as a declaration does.
export function namedFn<F extends (...args:never[])=>unknown>(name:string,fn:F):F{
  return Object.defineProperty(fn,"name",{value:name,configurable:true});
}

// A Rust variant is a unit, a tuple or a record. Keep the discriminant
// separate even for single-field tuple variants and positional tuples.
// With a named discriminant, store each tuple under its own variant key.
export type Cases<F,Tag extends {[K in keyof F]:unknown}={[K in keyof F]:K},TagKey extends string="tag"> = {
  [K in keyof F]: F[K] extends [] ? Record<TagKey,Tag[K]> :
    F[K] extends [infer T] ? Record<TagKey,Tag[K]> & Record<TagKey extends "tag"?"data":K,T> :
    F[K] extends readonly unknown[] ? Record<TagKey,Tag[K]> & Record<TagKey extends "tag"?"data":K,F[K]> :
    Record<TagKey,Tag[K]>&F[K]
}[keyof F];

// A read through the same data slot for both a local index and a pair
// loses the payload type in Native AOT. Preserve the tag while giving
// each tuple variant its own field, as in named enum matches.
export type VariantCases<F> = {
  [K in keyof F]: F[K] extends [] ? {tag:K} :
    F[K] extends [infer T] ? {tag:K}&Record<K,T> :
    F[K] extends readonly unknown[] ? {tag:K}&Record<K,F[K]> :
    {tag:K}&F[K]
}[keyof F];

// Distinct projections may expose tag-only values or positional payloads
// through a single data property. Reject either layout when the caller
// requires a named field, even if the old representation passes through JS.
export function requireFields(tags: object,...keys:string[]){
  return (value:{tag:string})=>{
    if(!("tag" in value)||!Object.hasOwn(tags,value.tag)||"data" in value)throw TypeError("incompatible enum payload");
    for(const key of keys)if((value.tag===key)!==Object.hasOwn(value,key))throw TypeError("wrong variant field");
  };
}

export function matchTag<K extends string,V>(value:{tag:K},patterns:readonly NoInfer<K>[],yes:V,no:V):V {
  return patterns.includes(value.tag)?yes:no;
}

// Capacity is part of both the Rust type and the runtime invariant.
export class CapacityError<T>{
  constructor(private readonly value:T){}
  element(){return this.value;}
}
export class ArrayVec<T,const N extends number>{
  private readonly items:T[]=[];
  constructor(private readonly limit:N){
    if(!Number.isInteger(limit)||limit<0||limit>0xffff_ffff)throw RangeError("invalid capacity");
  }
  len(){return this.items.length;}
  is_empty(){return this.items.length===0;}
  capacity(){return this.limit;}
  try_push(value:T):Result<void,CapacityError<T>> {
    if(this.items.length===this.limit)return Err(new CapacityError(value));
    this.items.push(value);
    return Ok(undefined);
  }
  push(value:T){
    if(this.items.length===this.limit)throw RangeError("ArrayVec capacity exceeded");
    this.items.push(value);
  }
  as_slice():readonly T[]{return this.items;}
}

// A copied newtype with a single ordered field derives comparison from
// that field. Rust's max keeps the last equal value and min the first.
export abstract class Ord<T extends number>{
  protected constructor(protected readonly value:T){}
  clamp(min:this,max:this):this{
    if(min.value>max.value)throw RangeError("min > max");
    return this.value<min.value?min:this.value>max.value?max:this;
  }
  max(other:this):this{return Number(this.value)>Number(other.value)?this:other;}
  min(other:this):this{return Number(this.value)<=Number(other.value)?this:other;}
}

export class Mut<T>{
  constructor(public v:T){}
}

// Borrowed scalar storage. Keep the checked u32 width on every write.
export class MutU32 {
  #value:u32;
  constructor(value:u32,private readonly checked=true){this.#value=u32(value);}
  get v(){return this.#value;}
  set v(next:u32){this.#value=this.checked?u32(next):next>>>0;}
  is_multiple_of(rhs:u32){
    const n=u32(rhs);
    return n===0?this.#value===0:this.#value%n===0;
  }
}

export class MutU64 {
  wrapping_add(rhs:u64){return BigInt.asUintN(64,this.#value+rhs);}
  #value:u64;
  constructor(value:u64,private readonly checked=true){this.#value=u64.check(value);}
  get v(){return this.#value;}
  set v(next:u64){this.#value=this.check(next);}
  check(value:u64){return this.checked?u64.check(value):BigInt.asUintN(64,value);}
  add(rhs:u64){return this.check(this.#value+rhs);}
  saturating_sub(rhs:u64){return u64.saturating_sub(this.#value,rhs);}
  is_multiple_of(rhs:u64){return u64.is_multiple_of(this.#value,rhs);}
}

// Compare the first slot against numeric unit cases without allocating
// a list per match or indexing an array of unknown native shape.
export function tupleIs<T extends number>([head]:readonly [T,...unknown[]],
    a:NoInfer<T>,b?:NoInfer<T>,c?:NoInfer<T>,d?:NoInfer<T>){
  const n=Number(head);return n===a||n===b||n===c||n===d;
}

// The public signature pairs each tag with its own numeric first field.
// Fixed arguments and destructuring keep the native path allocation-free.
export function hasTag<V extends readonly [string,...unknown[]]>(value:V,tag:V[0]):boolean{const [kind]=value;return kind===tag;}
type TuplePattern<V>=V extends readonly [infer K extends string,infer A extends number,...unknown[]]?[K,A]:never;
export function matchesTuple<V extends readonly [string,...unknown[]]>(value:V,...pattern:TuplePattern<V>):boolean;
export function matchesTuple<V extends readonly [string,...unknown[]]>(value:V,...pattern:[...TuplePattern<V>,...TuplePattern<V>]):boolean;
export function matchesTuple(value:readonly [string,...unknown[]],tag:string,first:number,next?:string,second?:number){
  const [name,field]=value;
  return name===tag&&field===first||name===next&&field===second;
}

export function assert_eq_ok<T,E,F>(a:Result<T,E>,b:Result<T,F>,eq:(a:T,b:T)=>boolean){
  if(!a.ok||!b.ok||!eq(a.value,b.value))throw Error("assertion failed: expected matching Ok values");
}
// Arms contain enum constants, strings and already evaluated boolean locals.
// A guarded row must not replace the next unguarded row with the same key.
export function match_pair<A extends number,B extends number,T extends number|string>(
    value:readonly [A,B],arms:readonly ([A,B,T]|[A,B,boolean,T])[]):T|null {
  for(const arm of arms){
    if(arm[0]!==value[0]||arm[1]!==value[1])continue;
    if(arm.length===3)return arm[2];
    if(arm[2])return arm[3];
  }
  return null;
}
export function debug_value(value:{fmt(f:fmt.Formatter):fmt.Result}):string {
  let text="";
  const result=value.fmt({write_str(piece){text+=piece;return {ok:true,value:undefined};}});
  if(!result.ok)throw result.error;
  return text;
}
// format_args! borrows the value once but dispatches its formatter every
// time the diagnostic consumer asks to render the argument.
export function debug_argument(value:{fmt(f:fmt.Formatter):fmt.Result}){
  return {debug(){return debug_value(value);}};
}
export function panic_debug(pattern:string,...args:string[]):never {
  const parts=pattern.split("{:?}");
  let text=parts[0];
  for(let i=0;i<args.length;i++)text+=args[i]+parts[i+1];
  throw Error(text);
}
export {SymbolIndexMap, RustIterator, type Iterator} from "./symbol-index";
export {type Send,AssertUnwindSafe,Drop,forward,named,thread,unwind} from "./unwind";

// Preserve the resolved discriminant and names of the supplied fields.
// Nested external values use their host data fields, which may differ
// from manually implemented Rust Debug text for those opaque inputs.
export function debugUnit(labels:Readonly<Record<number,string>>,tag:number){
  return String(new Map(Object.entries(labels)).get(String(tag)));
}
function payloadField(value:unknown){
  if(!value||typeof value!=="object")return String(value);
  try{return JSON.stringify(value);}
  catch{
    // Common wrappers store a bigint. Read their own fields rather than
    // losing precision or invoking arbitrary Debug implementations.
    const fields:string[]=[];
    for(const entry of Object.entries(value)){
      const k=String(entry[0]),v=entry[1];
      if(typeof v!=="function")fields.push(k+": "+debugValue(v));
    }
    return "{ "+fields.join(", ")+" }";
  }
}
export function debugPayload(labels:Readonly<Record<number,string>>,value:{tag:number}){
  const fields:string[]=[];
  for(const [k,x] of Object.entries(value)){
    if(k!=="tag"&&typeof x!=="function")fields.push(k+": "+payloadField(x));
  }
  return debugUnit(labels,value.tag)+" { "+fields.join(", ")+" }";
}

// Closed integer intervals and literals. The translator restricts the
// values to immutable scalar constants or fields, with a lazy fallback.
export function matchInt<T>(value:bigint,...arms:([number,T]|[number,number,T])[]):T|undefined{
  for(const arm of arms){
    if(arm.length===2){
      if(value===BigInt(arm[0]))return arm[1];
    }else if(value>=BigInt(arm[0])&&value<=BigInt(arm[1]))return arm[2];
  }
}

// Patterns are either a list of unit/tuple constructors or a single
// constructor followed by numeric alternatives for its first field.
type TupleKey=readonly [string]|((...args:never[])=>readonly [string,...unknown[]])|number;
function tupleArm(tag:string,field:unknown,tests:readonly TupleKey[]){
  let hit=false,filter=false;
  for(const item of tests){
    if(typeof item==="number"){
      filter=true;
      if(hit&&field===item)return true;
    }else if(typeof item==="function"){if(tags.get(item)===tag)hit=true;}
    else if(String(item)===tag)hit=true;
  }
  return hit&&!filter;
}
export function matchTuple<const A extends readonly (readonly TupleKey[]|string)[]>([tag,field]:readonly [string,...unknown[]],...arms:A):Extract<A[number],string>{
  let tests:readonly TupleKey[]=[];
  for(const arm of arms){
    if(typeof arm!=="string"){tests=arm;continue;}
    if(tupleArm(tag,field,tests))return arm as Extract<A[number],string>;
  }
  throw Error("non-exhaustive tuple match");
}

export function matchesVariant(value:number|{tag:number;v0:unknown},pattern:{tag:number;v0:number}){
  if(typeof value!=="object")return false;
  const {tag,v0}=value;
  return tag===pattern.tag&&v0===pattern.v0;
}
export {CheckedResult} from "./checked-result";
export {AnsiColor,Color,Style,Effects,write_ansi} from "./host-style";

export function enumCases<E extends number,T>(arms:Record<string,T>){
  const values=Object.values(arms);
  return (tag:E)=>{
    if(typeof tag!=="number"||tag<0||!Number.isInteger(tag))
      throw TypeError("invalid enum discriminant");
    const value=values.at(tag);
    if(value===undefined)throw Error("missing enum variant");
    return value;
  };
}
export function integer_range(start:bigint,end:bigint,inclusive=false){
  const out:bigint[]=[];
  const stop=BigInt(end)+(inclusive?1n:0n);
  for(let i=BigInt(start);i<stop;i+=1n)out.push(i);
  return out;
}
export function should_panic(run:()=>void,expected:string){
  try{run();}catch(e){
    if(e instanceof RangeError&&String(e).slice("RangeError: ".length).includes(expected))return;
    throw e;
  }
  throw Error("test did not panic as expected");
}

// Keep the u32 payload distinct from the bigint used by NonZero<u64>.
// Mixing their get() calls in a single ABI graph widens both on Native.
export class NonZeroU32{
    private constructor(readonly value:number){}
    static new(value:number):Option<NonZeroU32>{
        if(!Number.isInteger(value)||value<0||value>0xffff_ffff)throw RangeError("invalid u32");
        return value===0?None:new NonZeroU32(value);
    }
    get(){return this.value;}
}
