// Local source files share one crate. Remapping and cross-crate identities
// require the upstream session configuration and are not enabled yet.
export {checked_partition_point as partition_point} from "./collection-pairs";
export type FileName=string;
export type StableSourceFileId=string;
export const StableSourceFileId={
  from_filename_in_current_crate(name:FileName) { return name; }
};
export type u32=number;
export const OffsetOverflowError="source file offset overflow";
export function Err(message:string):never { throw RangeError(message); }
export const u32={
  MAX:0xffff_ffff,
  try_from(value:number):number {
    if(!Number.isInteger(value) || value<0 || value>0xffff_ffff)return Err(OffsetOverflowError);
    return value;
  }
};
export type BytePos=u32;
export type RelativeBytePos=u32;
export const BytePos={from_u32:u32.try_from,from_usize:u32.try_from};
export const RelativeBytePos={from_u32:u32.try_from,from_usize:u32.try_from};
export function cmp(a:number,b:number) { return a-b; }

// Encode Err(insertion point) as -(point + 1) so index zero is unambiguous.
export class Vec<T> {
  private values:T[]=[];
  push(value:T) { this.values.push(value); }
  map<U>(f:(x:T)=>U){return this.values.map(f);}
  last():T|undefined { return this.values[this.values.length-1]; }
  at(i:number) { return this.values[i]; }
  binary_search_by(compare:(value:T)=>number) {
    let lo=0,hi=this.values.length;
    while(lo<hi) {
      const mid=lo+Math.floor((hi-lo)/2);
      const order=compare(this.values[mid]);
      if(order===0)return mid;
      if(order<0)lo=mid+1;
      else hi=mid;
    }
    return -lo-1;
  }
}
export type MutString={str:string};
export type CharPos=number;
export type u8=number;
export function assert(value:boolean) {
  if(!value)throw RangeError("invalid character boundary");
}
// Local files are created with decoded line starts, already frozen.
// Cross-crate difference lists require a separate decoder and mutable lock.
export type SourceFileLines={readonly Lines:readonly RelativeBytePos[]};
export const SourceFileLines={
  Lines(lines:RelativeBytePos[]):SourceFileLines{return {Lines:Object.freeze(lines)};}
};
export type FreezeLock<T>=Readonly<T>;
export const FreezeLock={frozen<T extends object>(value:T){return Object.freeze(value);}};

export class Bytes{
  constructor(readonly data:Uint8Array,readonly byteStart:number,readonly byteEnd:number){}
  len(){return this.byteEnd-this.byteStart;}
  at(i:number){
    if(!Number.isInteger(i)||i<0||i>=this.len())throw RangeError("index out of bounds");
    return this.data[this.byteStart+i];
  }
  split_at(i:number){
    if(!Number.isInteger(i)||i<0||i>this.len())throw RangeError("index out of bounds");
    const mid=this.byteStart+i;
    return [new Bytes(this.data,this.byteStart,mid),new Bytes(this.data,mid,this.byteEnd)] as const;
  }
}
export function as_bytes(text:string){
  const data=TextEncoder.prototype.encode.call(new TextEncoder(),text);
  return new Bytes(data,0,data.length);
}

export type usize=number;
export const CharPos=u32.try_from;

// Current compilation uses local paths with no --remap-path-prefix rules.
export class FilePathMapping {
  to_real_filename(working_dir:string,path:string):FileName {
    return path.startsWith("/") ? path : working_dir+"/"+path;
  }
}

export type SourceFileAndBytePos={sf:import("../output/rustc_span/src/lib.partial").SourceFile,pos:BytePos};
export type OffsetOverflowError=typeof OffsetOverflowError;
export type Result<T,E>=T; // Error path throws, including file offset overflow.
export type Option<T>=T|undefined;
export type Arc<T>=T;
export const Arc={clone<T>(value:T){return value;}};
export function Ok<T>(value:T):T { return value; }
export const FileName={Real(path:string) {return path;}};
export function debug_assert_eq(a:string,b:string) {
  if(a!==b)throw Error("source file identity mismatch");
}

// The local SourceMap is owned by one Bun thread.
export class RwLock<T> {
  constructor(private value:T) {}
  borrow(){return this.value;}
  borrow_mut(){return this.value;}
}
export const UnhashMap=Map;
export class MonotonicVec<T> {
  private values:T[]=[];
  is_empty(){return this.values.length===0;}
  push(value:T) {this.values.push(value);}
  last():T|undefined {return this.values[this.values.length-1];}
  at(index:number) {
    if(index<0 || index>=this.values.length)throw RangeError("source file index");
    return this.values[index];
  }
  partition_point(test:(value:T)=>boolean) {
    let lo=0,hi=this.values.length;
    while(lo<hi) {
      const mid=lo+Math.floor((hi-lo)/2);
      if(test(this.values[mid]))lo=mid+1;
      else hi=mid;
    }
    return lo;
  }
}

class CheckedSum {
  constructor(private value:number) {}
  ok_or(message:string) {
    if(this.value>u32.MAX)return Err(message);
    return this.value;
  }
}
export function checked_add(a:number,b:number){return new CheckedSum(a+b);}

export class File {
  constructor(private bytes:Uint8Array<ArrayBuffer>) {}
  static async open(path:string) {
    return new File(new Uint8Array(await new Response(Bun.file(path)).arrayBuffer()));
  }
  metadata() {return this;}
  len() {return this.bytes.length;}
  async read_to_string() {
    const b=this.bytes;
    let text=String(await new Response(b).text());
    // Response consumes a UTF-8 BOM and replaces malformed sequences.
    // Restore the BOM and confirm every replacement character was literal.
    if(b[0]===239 && b[1]===187 && b[2]===191)text="\uFEFF"+text;
    let offset=0,start=0;
    for(let i=text.indexOf("\uFFFD");i>=0;i=text.indexOf("\uFFFD",start)) {
      offset+=Buffer.byteLength(text.slice(start,i));
      if(b[offset]!==239 || b[offset+1]!==191 || b[offset+2]!==189)throw Error("invalid UTF-8");
      offset+=3;
      start=i+1;
    }
    return text;
  }
}
export type RealFileName=string;

// The local projection reads a MonotonicVec, allowing appends only through
// SourceMap registration. Existing file handles retain their identity.
export type MappedReadGuard<T extends MonotonicVec<unknown>>=Readonly<Omit<T,"push">>;
export class ReadGuard {
  static map<T,U extends MonotonicVec<unknown>>(guard:T,project:(value:T)=>U):MappedReadGuard<U>{
    return project(guard);
  }
}

// These bounds are values, never advancing iterators. A plain numeric
// record keeps the same start/end layout as spans and format input ranges.
export type Range<T extends number>={
  readonly start:T;
  readonly end:T;
  contains(value:T):boolean;
  clone():Range<T>;
};
export function Range<T extends number>(start:T,end:T):Range<T>{
  return {
    start,end,
    contains(value:T){return start<=value&&value<end;},
    clone(){return Range(start,end);},
  };
}

export type SyntaxContext=u32;
export const SyntaxContext={root:()=>0,from_u32(n:number){
  if(n>0x1fff_ffff)throw RangeError("syntax context overflow");
  return u32.try_from(n);
}};
type InlineConstructor<T>=new(lo:BytePos,hi:BytePos,ctxt:SyntaxContext,parent:null)=>T;

// The local span representation is expanded. Never silently substitute a
// cross-session interner or erase a parent when InlineCtxt cannot store it.
export abstract class Inline<D extends {ctxt:SyntaxContext;with_ctxt(c:SyntaxContext):S},S>{
  constructor(readonly start:BytePos,readonly end:BytePos,readonly context:SyntaxContext,readonly parent:null){
    u32.try_from(start);u32.try_from(end);u32.try_from(context);
    if(parent!==null||start>end||end-start>=32768||context>=65536)throw RangeError("expected ordered inline span");
  }
  static new<T>(this:InlineConstructor<T>,lo:BytePos,hi:BytePos,ctxt:SyntaxContext,parent:null){
    if(lo>hi)[lo,hi]=[hi,lo];
    return new this(lo,hi,ctxt,parent);
  }
  static new_ordered<T>(this:InlineConstructor<T>,lo:BytePos,hi:BytePos,ctxt:SyntaxContext,parent:null){
    return new this(lo,hi,ctxt,parent);
  }
  abstract data_untracked():D;
  data(){return this.data_untracked();}
  map_ctxt(f:(ctxt:SyntaxContext)=>SyntaxContext):S{
    const data=this.data();
    return data.with_ctxt(f(data.ctxt));
  }
}
interface SpanParts {readonly start:BytePos;readonly end:BytePos;readonly context:SyntaxContext;readonly parent:null}
export function assert_span_eq(a:SpanParts|null,b:SpanParts|null){
  if(a===b)return;
  if(a===null||b===null||a.start!==b.start||a.end!==b.end||a.context!==b.context||a.parent!==b.parent)
    throw Error("span mismatch");
}
export function SourceSome<T extends {}>(value:T):T{return value;}
