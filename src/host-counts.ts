export {black_box} from "./std-checked";
export type BitCount=(x:bigint,bits:number)=>number;
// The width is the Rust generic type argument, separate from the value.
// Check the full bigint before taking 32-bit windows with Math.clz32.
function unsigned(x:bigint,bits:number){
  if(bits!==8&&bits!==16&&bits!==32&&bits!==64&&bits!==128)throw RangeError("unsupported bit width");
  const value=BigInt(x);
  if(typeof x!=="bigint"||value<0n||value>=(1n<<BigInt(bits)))throw RangeError("out of range for bit count");
  return value;
}
export function ctlz(x:bigint,bits:number){
  x=unsigned(x,bits);
  if(x===0n)return bits;
  let skipped=0;
  while(bits>32){
    bits-=32;
    const word=Number((x>>BigInt(bits))&0xffff_ffffn);
    if(word!==0)return skipped+Math.clz32(word);
    skipped+=32;
  }
  return skipped+Math.clz32(Number(x&0xffff_ffffn))-(32-bits);
}
export function cttz(x:bigint,bits:number){
  x=unsigned(x,bits);
  if(x===0n)return bits;
  let skipped=0;
  for(;;){
    const word=Number(x&0xffff_ffffn);
    if(word!==0)return skipped+31-Math.clz32(word&-word);
    skipped+=32;
    x>>=32n;
  }
}
