// The byte literal has already been decoded by the Rust lexer. One JS
// code unit represents one octet, including \x80..\xff and embedded NUL.
export type ByteSlice=Uint8Array;
class ByteArray{
  constructor(private readonly data:ByteSlice){}
  as_slice(){return this.data;}
}
export function bytes(s:string){return new ByteArray(Buffer.from(s,"latin1"));}

// Byte pointers can only come from an intact borrowed slice. A native
// Uint8Array view carries its length across black_box without copying.
export const ByteSlice={
  len(data:ByteSlice){return BigInt(data.length);},
  as_ptr(data:ByteSlice){return data;},
};
export function compare_bytes(a:ByteSlice,b:ByteSlice,len:bigint){
  if(len<0n||len>BigInt(a.length)||len>BigInt(b.length))throw RangeError("comparison outside the borrowed bytes");
  const n=Number(len);
  const left=Uint8Array.prototype.subarray.call(a,0,n);
  const right=Uint8Array.prototype.subarray.call(b,0,n);
  return BigInt(Buffer.compare(left,right));
}
