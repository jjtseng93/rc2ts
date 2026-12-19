export type i128=bigint;
export type u128=bigint;
export type Size=number;
export const Size={from_bytes(bytes:number):Size{return bytes;}};
export {Integer} from "../output/rustc_abi/src/lib.Integer.enum";
export type str=string;
function signed(bits:bigint){
  const limit=1n<<(bits-1n);
  return {MIN:-limit,MAX:limit-1n};
}
function unsigned(bits:bigint){return {MIN:0n,MAX:(1n<<bits)-1n};}
export const i8=signed(8n),i16=signed(16n),i32=signed(32n),i64=signed(64n),i128=signed(128n);
export const u8=unsigned(8n),u16=unsigned(16n),u32=unsigned(32n),u64=unsigned(64n),u128=unsigned(128n);

export function match<T extends number|string|bigint>(key:number,entries:readonly (number|T)[]):T{
  for(let i=0;i<entries.length;i+=2)if(entries[i]===key)return entries[i+1] as T;
  throw RangeError("Integer");
}
export function match_range(x:bigint,ranges:readonly (bigint|number)[],fallback:number){
  for(let i=0;i<ranges.length;i+=3){
    const lo=ranges[i],hi=ranges[i+1],tag=ranges[i+2];
    if(typeof lo!=="bigint" || typeof hi!=="bigint" || typeof tag!=="number")throw TypeError("Integer range");
    if(lo<=x && x<=hi)return tag;
  }
  return fallback;
}
