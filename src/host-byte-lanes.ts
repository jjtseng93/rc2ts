// A byte window borrows the original UTF-8 storage, including on a
// non-aligned start. Only split into complete chunks plus a final slice.
import {Bytes} from "./source";

class Chunks {
  constructor(private data:Bytes,private width:number){}
  iter(){return this;}
  *enumerate(){
    const {data,byteStart,byteEnd}=this.data;
    let index=0;
    for(let start=byteStart;start<byteEnd;start+=this.width)
      yield {chunk_index:index++,chunk:new Bytes(data,start,start+this.width)};
  }
}
export function as_chunks(input:Bytes,width:number){
  if(!Number.isSafeInteger(width)||width<=0)throw RangeError("zero or invalid chunk size");
  const [whole,tail]=input.split_at(input.len()-input.len()%width);
  return [new Chunks(whole,width),tail] as const;
}

// The accepted instruction sequences observe a comparison only through
// a sign-bit mask. Keep it packed, with bit 0 at the lowest address.
// The load borrows the immutable view. Never read into the next chunk.
export function _mm_loadu_si128(chunk:Bytes){
  if(chunk.len()!==16)throw RangeError("expected sixteen byte lanes");
  return chunk;
}
export function _mm_set1_epi8(n:number){return (n<<24)>>24;}
export function _mm_cmplt_epi8(chunk:Bytes,byte:number){
  let mask=0;
  for(let i=0;i<16;i++)if(((chunk.data[chunk.byteStart+i]<<24)>>24)<byte)mask|=1<<i;
  return mask;
}
export function _mm_cmpeq_epi8(chunk:Bytes,byte:number){
  let mask=0;
  for(let i=0;i<16;i++)if(chunk.data[chunk.byteStart+i]===(byte&255))mask|=1<<i;
  return mask;
}
export function _mm_movemask_epi8(comparison:number){return comparison&0xffff;}
export const lsx_vld=_mm_loadu_si128;
export function lsx_vmskltz_b(lanes:Bytes|number){
  return typeof lanes==="number"?lanes:_mm_cmplt_epi8(lanes,0);
}
export const lsx_vseqi_b=_mm_cmpeq_epi8;
export const lsx_vpickve2gr_w=_mm_movemask_epi8;
export function trailing_zeros(mask:number){
  return mask===0?32:31-Math.clz32(mask&-mask);
}
