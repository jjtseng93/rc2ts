// Local source files share one crate. Remapping and cross-crate identities
// require the upstream session configuration and are not enabled yet.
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
export const BytePos={from_u32:u32.try_from};
export const RelativeBytePos={from_u32:u32.try_from,from_usize:u32.try_from};
export function cmp(a:number,b:number) { return a-b; }

// Encode Err(insertion point) as -(point + 1) so index zero is unambiguous.
export class Vec<T> {
  private values:T[]=[];
  push(value:T) { this.values.push(value); }
  last() { return this.values[this.values.length-1]; }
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
function analyze_multibyte_chars(src:string) {
  const multibyte_chars:{pos:number,bytes:number}[]=[];
  for(let i=0,pos=0;i<src.length;) {
    const ch=src.codePointAt(i)!;
    const bytes=ch<128?1:ch<2048?2:ch<65536?3:4;
    if(bytes>1)multibyte_chars.push({pos,bytes});
    pos+=bytes;
    i+=bytes===4?2:1;
  }
  return multibyte_chars;
}
export const analyze_source_file={analyze_source_file:analyze_multibyte_chars};
export type usize=number;
export const CharPos=u32.try_from;
