// Primitive unsigned bounds and host data for slice indices. On supported
// aarch64/x86-64 targets, usize spans the full unsigned 64-bit domain.
export type usize=bigint;
export const u32={MAX:0xffff_ffffn} as const;
export function assert(ok:boolean){if(!ok)throw RangeError("index out of bounds");}
function check(value:bigint):bigint{
  assert(typeof value==="bigint"&&0n<=value&&value<=0xffff_ffff_ffff_ffffn);
  return value;
}
export const usize={MAX:0xffff_ffff_ffff_ffffn} as const;
export function wrap(a:bigint,b:bigint):bigint{return (check(a)+check(b))&0xffff_ffff_ffff_ffffn;}
export function add(a:bigint,b:bigint):bigint{return check(check(a)+check(b));}
export interface Ref<I>{value:I}
export interface Debug{readonly self:usize}
export interface Hash{index():usize}
export namespace ops{
  export type RangeFull={readonly kind:"RangeFull"};
  export const RangeFull:RangeFull={kind:"RangeFull"};
  export type Range<I>={readonly kind:"Range";readonly start:I;readonly end:I};
  export function Range<I>(r:{start:I;end:I}):Range<I>{return {kind:"Range",start:r.start,end:r.end};}
  export type RangeFrom<I>={readonly kind:"RangeFrom";readonly start:I};
  export function RangeFrom<I>(r:{start:I}):RangeFrom<I>{return {kind:"RangeFrom",start:r.start};}
  export type RangeTo<I>={readonly kind:"RangeTo";readonly end:I};
  export function RangeTo<I>(end:I):RangeTo<I>{return {kind:"RangeTo",end};}
  export interface RangeInclusive<I>{readonly kind:"RangeInclusive";
    start():I;
    end():I;
  }
  export const RangeInclusive={new<I>(start:I,end:I){return {kind:"RangeInclusive" as const,start(){return start;},end(){return end;}};}};
  export type RangeToInclusive<I>={readonly kind:"RangeToInclusive";readonly end:I};
  export function RangeToInclusive<I>(end:I):RangeToInclusive<I>{return {kind:"RangeToInclusive",end};}
}
export namespace core.range{
  export type Range<I>={readonly kind:"CoreRange";readonly start:I;readonly end:I};
  export function Range<I>(r:{start:I;end:I}):Range<I>{return {kind:"CoreRange",start:r.start,end:r.end};}
  export type RangeFrom<I>={readonly kind:"CoreRangeFrom";readonly start:I};
  export function RangeFrom<I>(r:{start:I}):RangeFrom<I>{return {kind:"CoreRangeFrom",start:r.start};}
  export type RangeInclusive<I>={readonly kind:"CoreRangeInclusive";readonly start:I;readonly last:I};
  export function RangeInclusive<I>(r:{start:I;last:I}):RangeInclusive<I>{return {kind:"CoreRangeInclusive",start:r.start,last:r.last};}
  export type RangeToInclusive<I>={readonly kind:"CoreRangeToInclusive";readonly last:I};
  export function RangeToInclusive<I>(r:{last:I}):RangeToInclusive<I>{return {kind:"CoreRangeToInclusive",last:r.last};}
}
type Ranges<I>=ops.RangeFull|ops.Range<I>|ops.RangeFrom<I>|ops.RangeTo<I>|ops.RangeInclusive<I>|ops.RangeToInclusive<I>
  |core.range.Range<I>|core.range.RangeFrom<I>|core.range.RangeInclusive<I>|core.range.RangeToInclusive<I>;
export type SliceIndex<T,Self=unknown>=unknown extends Self?usize|Ranges<usize>:Self extends Debug&Hash?usize:
 Self extends ops.RangeInclusive<unknown>?ops.RangeInclusive<usize>:
 Self extends {kind:infer K}?Extract<Ranges<usize>,{kind:K}>:never;
