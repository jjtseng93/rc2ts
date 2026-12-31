import type {Chars,Result} from "./compat";
import {text} from "./host-text";
import {Option} from "./std-checked";
import ByteString from "./std-str";

// Borrow the backing array for the duration of the method call.
class Slice<T extends {}>{
  constructor(private readonly items:T[]){}
  iter(){return new Iter(this.items);}
  sort_by(compare:(a:T,b:T)=>number){this.items.sort(compare);}
  sort_unstable_by(compare:(a:T,b:T)=>number){this.items.sort(compare);}
}
export function seq<T extends {}>(items:T[]){return new Slice(items);}
// Keep the Some payload separate from the array returned by a successful
// collect_result. Both are Rust Result objects with the same public fields.
class Present<T extends {}>{
  readonly ok=true;
  constructor(readonly value:T){}
}
export function ok_or<T extends {},E>(value:T|null,error:E):Result<T,E>{
  return value===null?{ok:false,error}:new Present(value);
}
export function ok_or_else<T extends {},E>(value:T|null,error:()=>E):Result<T,E>{
  return value===null?{ok:false,error:error()}:new Present(value);
}
// Rust consumes a cursor one element at a time. The nullable representation
// is valid only for non-null payloads, checked by the body translator.
// The type of an inferred local may be needed before either arm assigns
// its concrete cursor. Preserve only the capabilities of that adapter.
export type IterView<T extends {},D extends boolean,E extends boolean,P extends boolean>=Cursor<T>
  & (D extends true?{next_back():T|null;rev():IterView<T,true,E,false>}:unknown)
  & (E extends true?{len():number}:unknown)
  & (P extends true?{peek():T|null}:unknown);
export type Iterator<T extends {}>=Cursor<T>;
export type DoubleEndedIterator<T extends {},Exact extends boolean=false>=IterView<T,true,Exact,false>;
export type ExactSizeIterator<T extends {}>=IterView<T,false,true,false>;
export abstract class Cursor<T extends {}> implements Iterable<T>{
  abstract next():T|null;
  *[Symbol.iterator](){
    for(let v=this.next();v!==null;v=this.next())yield v;
  }
  map<U extends {}>(fn:(v:T)=>U):Cursor<U>{return new MapCursor(this,fn);}
  filter(test:(v:T)=>boolean):Cursor<T>{return new FilterCursor(this,test);}
  filter_map<U extends {}>(fn:(v:T)=>U|null):Cursor<U>{return new FilterMap(this,fn);}
  flat_map<U extends {}>(fn:(v:T)=>readonly U[]):Cursor<U>{return new FlatMap(this,fn);}
  flatten<U extends {}>(this:Cursor<readonly U[]>):Cursor<U>{return this.flat_map(row=>row);}
  enumerate():Cursor<[number,T]>{return new Enumerate(this);}
  peekable(){return new Peekable(this);}
  skip(n:number):Cursor<T>{return new Skip(this,n);}
  take(n:number):Cursor<T>{return new Take(this,n);}
  take_while(test:(v:T)=>boolean):Cursor<T>{return new TakeWhile(this,test);}
  chain(rest:Cursor<T>):Cursor<T>{return new Chain(this,rest);}
  zip<U extends {}>(other:Cursor<U>):Cursor<[T,U]>{return new Zip(this,other);}
  collect(){
    const out:T[]=[];
    for(let v=this.next();v!==null;v=this.next())out.push(v);
    return out;
  }
  collect_result<U,E>(this:Cursor<Result<U,E>>):Result<U[],E>{
    const values:U[]=[];
    for(let item=this.next();item!==null;item=this.next()){
      if(!item.ok)return item;
      values.push(item.value);
    }
    return {ok:true,value:values};
  }
  count(){
    let n=0;
    while(this.next()!==null)n++;
    return n;
  }
  last():T|null{
    let last:T|null=null;
    for(let v=this.next();v!==null;v=this.next())last=v;
    return last;
  }
  // Rust min keeps the first equal item, max the last.
  min(this:Cursor<T & (number|bigint|boolean)>){
    let best=this.next();
    if(best!==null)for(let v=this.next();v!==null;v=this.next()){
      if(typeof v==="bigint"&&typeof best==="bigint"?v<best:Number(v)<Number(best))best=v;
    }
    return Option<T>(best);
  }
  max(this:Cursor<T & (number|bigint|boolean)>){
    let best=this.next();
    if(best!==null)for(let v=this.next();v!==null;v=this.next()){
      if(typeof v==="bigint"&&typeof best==="bigint"?v>=best:Number(v)>=Number(best))best=v;
    }
    return Option<T>(best);
  }
  min_by(compare:(a:T,b:T)=>number){
    let best=this.next();
    if(best!==null)for(let v=this.next();v!==null;v=this.next())if(compare(best,v)>0)best=v;
    return Option<T>(best);
  }
  max_by(compare:(a:T,b:T)=>number){
    let best=this.next();
    if(best!==null)for(let v=this.next();v!==null;v=this.next())if(compare(best,v)<=0)best=v;
    return Option<T>(best);
  }
  nth(n:number){
    for(let i=0;i<n;i++)if(this.next()===null)return null;
    return this.next();
  }
  for_each(fn:(v:T)=>void){
    for(let v=this.next();v!==null;v=this.next())fn(v);
  }
  fold<U>(init:U,fn:(acc:U,v:T)=>U){
    let acc=init;
    for(let v=this.next();v!==null;v=this.next())acc=fn(acc,v);
    return acc;
  }
  any(test:(v:T)=>boolean){
    for(let v=this.next();v!==null;v=this.next())if(test(v))return true;
    return false;
  }
  all(test:(v:T)=>boolean){
    for(let v=this.next();v!==null;v=this.next())if(!test(v))return false;
    return true;
  }
  position(test:(v:T)=>boolean):number|null{
    for(let i=0;;i++){
      const v=this.next();
      if(v===null)return null;
      if(test(v))return i;
    }
  }
  find(test:(v:T)=>boolean):T|null{
    for(let v=this.next();v!==null;v=this.next())if(test(v))return v;
    return null;
  }
  find_map<U extends {}>(fn:(v:T)=>U|null):U|null{
    for(let v=this.next();v!==null;v=this.next()){
      const result=fn(v);
      if(result!==null)return result;
    }
    return null;
  }
}

// Select the source at the Rust call site. A separate slot per kind lets
// Bun specialize a loop that receives arrays and lazy adapters in turn.
export class IntoIterator<T extends {}> extends Cursor<T>{
  private i=0;
  private constructor(private readonly list:readonly T[]|null,private readonly it:Cursor<T>|null){super();}
  static from<T extends {}>(list:readonly T[]):IntoIterator<T>{return new IntoIterator(list,null);}
  static cursor<T extends {}>(it:Cursor<T>):IntoIterator<T>{return new IntoIterator(null,it);}
  into_iter(){return this;}
  next():T|null{
    const items=this.list;
    if(items)return items.at(this.i++)??null;
    return this.it!.next();
  }
}
abstract class ArrayCursor<T extends {}> extends Cursor<T>{
  abstract len():number;
  abstract next_back():T|null;
  rev(){return new Reverse(this);}
}
// Primitive scalars and tagged results have different storage and native
// access patterns. A result source stops at the first error without
// inspecting or consuming the remaining elements.
class ResultItems<T extends {}> extends ArrayCursor<T>{
  private lo=0;
  private hi:number;
  constructor(private readonly items:readonly T[]){super();this.hi=items.length;}
  len(){return this.hi-this.lo;}
  next():T|null{return this.lo<this.hi?this.items[this.lo++]:null;}
  next_back():T|null{return this.lo<this.hi?this.items[--this.hi]:null;}
  override collect_result<U,E>(this:ResultItems<Result<U,E>>):Result<U[],E>{
    const values:U[]=[];
    while(this.lo<this.hi){
      const item=this.items.at(this.lo++)!;
      if(!item.ok)return item;
      values.push(item.value);
    }
    return {ok:true,value:values};
  }
}
// A shared array followed immediately by map(...).collect::<Vec<_>>()
// needs no intermediate cursor. Keep the callback lazy until collect.
// Escaping and partially consumed adapters still use MapCursor.
class SliceSource<T extends {}>{
  constructor(private readonly items:readonly T[]){}
  map<U extends {}>(fn:(item:T)=>U){return new MappedSlice(this.items,fn);}
}
class MappedSlice<T extends {},U extends {}>{
  constructor(private readonly items:readonly T[],private readonly fn:(item:T)=>U){}
  collect(){return this.items.map(this.fn);}
}
// Keep an iterator of rows distinct from its element cursors. The outer
// storage carries arrays, while each inner iterator reads individual values.
class Rows<T extends readonly unknown[]> extends ArrayCursor<T>{
  private at=0;
  private end:number;
  constructor(private readonly rows:readonly T[]){super();this.end=rows.length;}
  len(){return this.end-this.at;}
  next():T|null{return this.at<this.end?this.rows[this.at++]:null;}
  next_back():T|null{return this.at<this.end?this.rows[--this.end]:null;}
}
// rustc_index validates I::new(len) before returning either iterator.
// Capture the length now, but read the elements only on next/next_back.
class Indices<I extends number> extends ArrayCursor<I>{
  private lo=0;
  constructor(private hi:number,max:number){
    super();
    if(hi>max)throw RangeError("index out of range");
  }
  len(){return this.hi-this.lo;}
  next(){return this.lo<this.hi?this.lo++ as I:null;}
  next_back(){return this.lo<this.hi?--this.hi as I:null;}
}
class EnumeratedItems<I extends number,T> extends ArrayCursor<[I,T]>{
  private readonly indices:Indices<I>;
  constructor(private readonly items:readonly T[],max:number){
    super();this.indices=new Indices<I>(items.length,max);
  }
  len(){return this.indices.len();}
  next():[I,T]|null{
    const i=this.indices.next();
    return i===null?null:[i,this.items[i]];
  }
  next_back():[I,T]|null{
    const i=this.indices.next_back();
    return i===null?null:[i,this.items[i]];
  }
}
type IndexedItems<I,T>=Readonly<import("./collections").IndexVec<I,T>>;
export class Iter<T extends {}> extends ArrayCursor<T>{
  static indices<I extends number,T>(items:IndexedItems<I,T>,max:number){return new Indices<I>(items.length,max);}
  static iter_enumerated<I extends number,T>(items:IndexedItems<I,T>,max:number){return new EnumeratedItems<I,T>(items,max);}
  static rows<T extends readonly unknown[]>(items:readonly T[]){return new Rows(items);}
  static cursors<T extends {}>(source:Cursor<T>){return new CursorSource(source);}
  static slice<T extends {}>(items:readonly T[]){return new SliceSource(items);}
  // Slice collection only copies the unread range. Calling each concrete
  // collector directly keeps native Bun from merging unrelated next() calls.
  override collect(){
    const out=this.items.slice(this.lo,this.hi);
    this.lo=this.hi;
    return out;
  }
  private lo=0;
  private hi:number;
  constructor(private readonly items:readonly T[]){super();this.hi=items.length;}
  len(){return this.hi-this.lo;}
  next():T|null{return this.lo<this.hi?this.items[this.lo++]:null;}
  next_back():T|null{return this.lo<this.hi?this.items[--this.hi]:null;}
  static results<T,E>(values:readonly Result<T,E>[]){return new ResultItems(values);}
  static range(first:number,end:number){return new Range(first,end);}
  static from(source:Chars):Cursor<string>{return new Forward(source);}
  static option<T extends {}>(item:T|null){return new One(item);}
  // Each borrowed record must be a writable object. Keep the same reference
  // and leave later elements untouched if the loop exits early.
  static *mutable<T extends object>(values:Iterable<T>){
    for(const item of values){
      if(typeof item!=="object"||item===null)throw TypeError("expected mutable record");
      yield item;
    }
  }
  // OptionFlatten constructs its single inner iterator immediately, but
  // does not read an element until next() or next_back() is requested.
  static into_flat_iter<T extends {}>(items:readonly T[]|null|undefined){
    return new Iter<T>(items??[]);
  }
  static bytes(source:Chars){return new Bytes(source);}
  static windows<T>(items:readonly T[],size:number){return new Sections(items,size,false);}
  static chunks<T>(items:readonly T[],size:number){return new Sections(items,size,true);}
  static split<T>(items:readonly T[],test:(v:T)=>boolean){return new SplitSlice(items,test);}
  static extend<T extends {}>(target:T[],source:Cursor<T>){
    for(let v=source.next();v!==null;v=source.next())target.push(v);
  }
}
class One<T extends {}> extends Cursor<T>{
  constructor(private item:T|null){super();}
  len(){return this.item===null?0:1;}
  next(){
    const value=this.item;
    this.item=null;
    return value;
  }
  next_back(){return this.next();}
  rev(){return this;}
  override collect(){
    const value=this.next();
    return value===null?[]:[value];
  }
}
// A forward search and a backward search can occur in the same caller.
// Keep the direction at the call site so native Bun specializes each
// pull to its own source, including pulls delayed by filter_map.
class Reverse<T extends {}> extends Cursor<T>{
  override filter_map<U extends {}>(fn:(v:T)=>U|null):Cursor<U>{return new ReverseFilterMap(this,fn);}
  override find_map<U extends {}>(fn:(v:T)=>U|null):U|null{
    for(let v=this.source.next_back();v!==null;v=this.source.next_back()){
      const result=fn(v);
      if(result!==null)return result;
    }
    return null;
  }
  override collect(){return this.source.collect().reverse();}
  constructor(private readonly source:ArrayCursor<T>){super();}
  len(){return this.source.len();}
  next(){return this.source.next_back();}
  next_back(){return this.source.next();}
  rev(){return this.source;}
}
class ReverseFilterMap<T extends {},U extends {}> extends Cursor<U>{
  constructor(private readonly source:Reverse<T>,private readonly fn:(v:T)=>U|null){super();}
  next(){return this.source.find_map(this.fn);}
}
// A half-open ops::Range is the iterator itself. Its fields always reflect
// what is still available, even after an interleaved next and next_back.
// A record can be an endpoint without implementing Step. Keep the public
// fields even when there is no iterator contract for those values.
export type Range<I=number>=[I] extends [number]?NumberRange<I>:{start:I;end:I};
class NumberRange<I extends number=number> extends ArrayCursor<I>{
  override map<U extends {}>(fn:(item:I)=>U){return new RangeMap(this,fn);}
  constructor(public start:I,public end:I){
    super();
    if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end))throw RangeError("invalid integer range");
  }
  next(){return this.start<this.end?this.start++ as I:null;}
  next_back(){return this.start<this.end?--this.end as I:null;}
  contains(item:I){return this.start<=item&&item<this.end;}
  is_empty(){return this.start>=this.end;}
  len(){
    const n=this.end-this.start;
    if(n<=0)return 0;
    if(!Number.isSafeInteger(n))throw RangeError("range length exceeds safe integer precision");
    return n;
  }
  clone(){return new NumberRange(this.start,this.end);}
}
export const Range=NumberRange;
// Range mapping stays lazy. Keep the concrete number cursor visible to
// native Bun when a module also maps over unrelated array element types.
class RangeMap<I extends number,U extends {}> extends Cursor<U>{
  constructor(private readonly source:NumberRange<I>,private readonly fn:(item:I)=>U){super();}
  next(){
    const v=this.source.next();
    return v===null?null:this.fn(v);
  }
  override collect(){
    const result:U[]=[];
    for(let v=this.source.next();v!==null;v=this.source.next())result.push(this.fn(v));
    return result;
  }
}
class Forward extends Cursor<string>{
  constructor(private readonly source:Chars){super();}
  next(){return this.source.next();}
  override all(test:(c:string)=>boolean){return this.source.all(test);}
}
class Peekable<T extends {}> extends Cursor<T>{
  private lookahead:T|null|undefined;
  constructor(private readonly source:Cursor<T>){super();}
  peek(){
    if(this.lookahead===undefined)this.lookahead=this.source.next();
    return this.lookahead;
  }
  next(){
    if(this.lookahead===undefined)return this.source.next();
    const v=this.lookahead;
    this.lookahead=undefined;
    return v;
  }
}
// A partial read of str::bytes only decodes the scalars it touches. Keep
// any remaining continuation bytes when a consumer stops mid-scalar.
class Bytes extends Cursor<number>{
  private scalar=0;
  private pending=0;
  constructor(private readonly source:Chars){super();}
  len(){return this.source.len()+this.pending;}
  override collect(){
    const out:number[]=[];
    for(let remaining=this.len();remaining>0;remaining--)out.push(this.next()!);
    return out;
  }
  next(){
    if(this.pending)return 0x80|((this.scalar>>>(6*--this.pending))&63);
    const ch=this.source.next();
    if(ch===null)return null;
    const n=ch.codePointAt(0)!;
    if(n<0x80)return n;
    this.scalar=n;
    this.pending=n<0x800?1:n<0x10000?2:3;
    return (this.pending===1?0xc0:this.pending===2?0xe0:0xf0)|(n>>>(6*this.pending));
  }
}
class MapCursor<T extends {},U extends {}> extends Cursor<U>{
  constructor(private readonly source:Cursor<T>,private readonly fn:(v:T)=>U){super();}
  next(){
    const v=this.source.next();
    return v===null?null:this.fn(v);
  }
}
class FilterCursor<T extends {}> extends Cursor<T>{
  constructor(private readonly source:Cursor<T>,private readonly test:(v:T)=>boolean){super();}
  next(){return this.source.find(this.test);}
}
class FilterMap<T extends {},U extends {}> extends Cursor<U>{
  override collect(){
    const out:U[]=[];
    for(let v=this.source.next();v!==null;v=this.source.next()){
      const mapped=this.fn(v);
      if(mapped!==null)out.push(mapped);
    }
    return out;
  }
  constructor(private readonly source:Cursor<T>,private readonly fn:(v:T)=>U|null){super();}
  next(){return this.source.find_map(this.fn);}
}
class FlatMap<T extends {},U extends {}> extends Cursor<U>{
  private current:readonly U[]=[];
  private at=0;
  constructor(private readonly source:Cursor<T>,private readonly fn:(v:T)=>readonly U[]){super();}
  next(){
    while(this.at===this.current.length){
      const v=this.source.next();
      if(v===null)return null;
      this.current=this.fn(v);
      this.at=0;
    }
    return this.current[this.at++];
  }
}
class CursorSource<T extends {}>{
  constructor(private readonly source:Cursor<T>){}
  flat_map<U extends {}>(fn:(v:T)=>Cursor<U>){return new FlatCursors(this.source,fn);}
}
class FlatCursors<T extends {},U extends {}> extends Cursor<U>{
  private inner:Cursor<U>|null=null;
  constructor(private readonly source:Cursor<T>,private readonly fn:(v:T)=>Cursor<U>){super();}
  next():U|null{
    while(true){
      if(this.inner){
        const item=this.inner.next();
        if(item!==null)return item;
        this.inner=null;
      }
      const v=this.source.next();
      if(v===null)return null;
      this.inner=this.fn(v);
    }
  }
}
class Enumerate<T extends {}> extends Cursor<[number,T]>{
  private index=0;
  constructor(private readonly source:Cursor<T>){super();}
  next():[number,T]|null{
    const v=this.source.next();
    return v===null?null:[this.index++,v];
  }
}
class Skip<T extends {}> extends Cursor<T>{
  override take(n:number){return new Prefix(this,n);}
  constructor(private readonly source:Cursor<T>,private remaining:number){super();}
  next(){
    while(this.remaining>0){
      this.remaining--;
      if(this.source.next()===null)return null;
    }
    return this.source.next();
  }
}
class Take<T extends {}> extends Cursor<T>{
  override collect(){
    const out:T[]=[];
    while(this.remaining){
      const v=this.next();
      if(v===null)break;
      out.push(v);
    }
    return out;
  }
  constructor(private readonly source:Cursor<T>,private remaining:number){super();}
  next(){
    if(this.remaining===0)return null;
    this.remaining--;
    return this.source.next();
  }
}
class TakeWhile<T extends {}> extends Cursor<T>{
  private done=false;
  constructor(private readonly source:Cursor<T>,private readonly test:(v:T)=>boolean){super();}
  next(){
    if(this.done)return null;
    const v=this.source.next();
    if(v===null||this.test(v))return v;
    this.done=true;
    return null;
  }
}
class Chain<T extends {}> extends Cursor<T>{
  private first=true;
  constructor(private readonly left:Cursor<T>,private readonly right:Cursor<T>){super();}
  next(){
    if(this.first){
      const v=this.left.next();
      if(v!==null)return v;
      this.first=false;
    }
    return this.right.next();
  }
}
class Zip<T extends {},U extends {}> extends Cursor<[T,U]>{
  constructor(private readonly left:Cursor<T>,private readonly right:Cursor<U>){super();}
  next():[T,U]|null{
    const a=this.left.next();
    if(a===null)return null;
    const b=this.right.next();
    return b===null?null:[a,b];
  }
}

// Keep skip().take() separate so its bounded read still delegates to the
// original skip cursor. take(0) must never force even the skipped prefix.
class Prefix<T extends {}> extends Cursor<T>{
  constructor(private readonly source:Skip<T>,private remaining:number){super();}
  next():T|null{
    if(this.remaining===0)return null;
    this.remaining--;
    return this.source.next();
  }
}

// An immutable split yields the empty slices around adjacent and trailing
// delimiters. Evaluate the predicate once for each element that is reached.
class SplitSlice<T> extends Cursor<readonly T[]>{
  private at=0;
  constructor(private readonly items:readonly T[],private readonly test:(v:T)=>boolean){super();}
  next(){
    const start=this.at;
    if(start>this.items.length)return null;
    while(this.at<this.items.length&&!this.test(this.items.at(this.at)!))this.at++;
    return this.items.slice(start,this.at++);
  }
}
class Sections<T> extends Cursor<readonly T[]>{
  private at=0;
  constructor(private readonly items:readonly T[],private readonly width:number,private readonly disjoint:boolean){
    super();
    if(!Number.isSafeInteger(width)||width<=0)throw RangeError("slice width must be positive");
  }
  len(){
    const rest=this.items.length-this.at;
    return this.disjoint?Math.ceil(rest/this.width):Math.max(0,rest-this.width+1);
  }
  next(){
    if(!this.len())return null;
    const start=this.at;
    this.at=this.disjoint?Math.min(this.items.length,start+this.width):start+1;
    return this.items.slice(start,start+this.width);
  }
}

class Lines extends Cursor<string>{
  private at=0;
  constructor(private readonly input:string){super();}
  override collect(){
    const lines:string[]=[];
    while(this.at<this.input.length)lines.push(this.next()!);
    return lines;
  }
  next(){
    const start=this.at;
    if(start===this.input.length)return null;
    const lf=this.input.indexOf("\n",start);
    if(lf<0){
      this.at=this.input.length;
      return this.input.slice(start);
    }
    this.at=lf+1;
    return this.input.slice(start,lf>start&&this.input[lf-1]==="\r"?lf-1:lf);
  }
}
// A Rust char array is a set of single-scalar separators, never a string
// formed by joining its entries. Keep internal slice bounds in UTF-16 and
// convert to UTF-8 only when returning a Rust position.
type Pattern=string|readonly string[];
function edge(input:string,chars:readonly string[],at:number,back:boolean){
  let i=back?at-1:at;
  if(i<0||i>=input.length)return 0;
  const last=input.charCodeAt(i);
  if(back&&last>=0xdc00&&last<=0xdfff)i--;
  const scalar=String.fromCodePoint(input.codePointAt(i)!);
  return chars.includes(scalar)?scalar.length:0;
}
function locate(input:string,pattern:Pattern,back:boolean,lo=0,hi=input.length):[number,number]|null{
  if(typeof pattern==="string"){
    const i=back?input.lastIndexOf(pattern,hi-pattern.length):input.indexOf(pattern,lo);
    return i<lo||i+pattern.length>hi?null:[i,i+pattern.length];
  }
  if(!pattern.length)return null;
  while(lo<hi){
    const size=edge(input,pattern,back?hi:lo,back);
    if(size)return back?[hi-size,hi]:[lo,lo+size];
    if(back){
      const c=input.charCodeAt(hi-1);
      hi-=c>=0xdc00&&c<=0xdfff?2:1;
    }else lo+=input.codePointAt(lo)!>0xffff?2:1;
  }
  return null;
}
class Split extends Cursor<string>{
  private lo=0;
  private hi:number;
  private first=true;
  private done=false;
  constructor(private readonly input:string,private readonly sep:Pattern,private readonly reverse:boolean){
    super();this.hi=input.length;
    if(typeof sep!=="string")this.sep=sep.slice();
  }
  next(){return this.part(this.reverse);}
  next_back(){return this.part(!this.reverse);}
  rev(){return new ReverseSplit(this);}
  private part(back:boolean):string|null{
    if(this.done)return null;
    const {lo,hi,input,sep}=this;
    if(sep===""){
      // Rust's empty pattern splits at scalar boundaries, including both
      // ends. A JS split("") would break astral characters in two.
      if(this.first){this.first=false;return "";}
      if(lo===hi){this.done=true;return "";}
      if(back){
        const last=input.charCodeAt(hi-1);
        this.hi-=last>=0xdc00&&last<=0xdfff?2:1;
        return input.slice(this.hi,hi);
      }
      this.lo+=input.codePointAt(lo)!>0xffff?2:1;
      return input.slice(lo,this.lo);
    }
    const found=locate(input,sep,back,lo,hi);
    if(!found){this.done=true;return input.slice(lo,hi);}
    const [start,end]=found;
    if(back){this.hi=start;return input.slice(end,hi);}
    this.lo=end;
    return input.slice(lo,start);
  }
}
class ReverseSplit extends Cursor<string>{
  constructor(private readonly source:Split){super();}
  next(){return this.source.next_back();}
  next_back(){return this.source.next();}
  rev(){return this.source;}
}
// Rust char_indices() returns the byte offset in the original string,
// including when reading from the back after advancing the front.
type IndexedChar=[number,string];
function width(cp:number){return cp<128?1:cp<2048?2:cp<65536?3:4;}
class CharIndices extends Cursor<IndexedChar>{
  private lo=0;
  private hi:number;
  private begin=0;
  private end:number;
  constructor(private readonly input:string){
    super();
    this.hi=input.length;
    this.end=Buffer.byteLength(input);
  }
  next():IndexedChar|null{
    if(this.lo===this.hi)return null;
    const cp=this.input.codePointAt(this.lo)!,offset=this.begin;
    this.lo+=cp>65535?2:1;
    this.begin+=width(cp);
    return [offset,String.fromCodePoint(cp)];
  }
  next_back():IndexedChar|null{
    if(this.lo===this.hi)return null;
    const unit=this.input.charCodeAt(--this.hi);
    if(unit>=0xdc00&&unit<=0xdfff)this.hi--;
    const cp=this.input.codePointAt(this.hi)!;
    this.end-=width(cp);
    return [this.end,String.fromCodePoint(cp)];
  }
  rev(){return new ReverseChars(this);}
}
class ReverseChars extends Cursor<IndexedChar>{
  constructor(private readonly source:CharIndices){super();}
  next(){return this.source.next_back();}
  next_back(){return this.source.next();}
  rev(){return this.source;}
}
class Utf8{
  constructor(private readonly input:string){}
  is_empty(){return this.input.length===0;}
  trim(){return text.trim(this.input);}
  char_indices(){return new CharIndices(this.input);}
  slice(begin:number,end?:number){return new ByteString(this.input).slice(begin,end);}
  is_char_boundary(index:number){return new ByteString(this.input).is_char_boundary(index);}
  get(begin:number,end?:number){
    const value=new ByteString(this.input);
    if(!value.is_char_boundary(begin)||end!==undefined&&(end<begin||!value.is_char_boundary(end)))return null;
    return value.slice(begin,end);
  }
  split_at(at:number):[string,string]{
    const value=new ByteString(this.input);
    return [value.slice(0,at),value.slice(at)];
  }
  split(sep:Pattern){return new Split(this.input,sep,false);}
  rsplit(sep:Pattern){return new Split(this.input,sep,true);}
  lines(){return new Lines(this.input);}
  split_once(sep:Pattern){return this.once(sep,false);}
  rsplit_once(sep:Pattern){return this.once(sep,true);}
  private once(sep:Pattern,back:boolean):[string,string]|null{
    const found=locate(this.input,sep,back);
    return found?[this.input.slice(0,found[0]),this.input.slice(found[1])]:null;
  }
  contains(chars:readonly string[]){return locate(this.input,chars,false)!==null;}
  starts_with(chars:readonly string[]){return edge(this.input,chars,0,false)!==0;}
  ends_with(chars:readonly string[]){return edge(this.input,chars,this.input.length,true)!==0;}
  strip_prefix(chars:readonly string[]){
    const n=edge(this.input,chars,0,false);
    return n?this.input.slice(n):null;
  }
  strip_suffix(suffix:Pattern){
    if(typeof suffix==="string")return this.input.endsWith(suffix)?this.input.slice(0,this.input.length-suffix.length):null;
    const n=edge(this.input,suffix,this.input.length,true);
    return n?this.input.slice(0,-n):null;
  }
  find(pattern:Pattern){return this.offset(pattern,false);}
  rfind(pattern:Pattern){return this.offset(pattern,true);}
  private offset(pattern:Pattern,back:boolean){
    const match=locate(this.input,pattern,back);
    return match?Buffer.byteLength(this.input.slice(0,match[0])):null;
  }
  trim_matches(pattern:Pattern){
    if(pattern==="")throw RangeError("expected a character");
    const chars=typeof pattern==="string"?[pattern]:pattern;
    let begin=0,end=this.input.length,n:number;
    while(begin<end&&(n=edge(this.input,chars,begin,false)))begin+=n;
    while(begin<end&&(n=edge(this.input,chars,end,true)))end-=n;
    return this.input.slice(begin,end);
  }
}
export function utf8(input:string){return new Utf8(input);}

// Re-evaluate the entire scrutinee on each trip through while let, including
// after continue. A break must not request another element or consume a peek.
export function* whileSome<T extends {}>(next:()=>T|null){
  for(let item=next();item!==null;item=next())yield item;
}
