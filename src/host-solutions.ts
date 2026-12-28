// Exhaustive matches over pairs of numeric enum discriminants. A null
// slot is a wildcard. Results are Copy constants or captured operands.
export const _=null;
export function match_pairs<T extends number>(a:T,b:T,...arms:[T|null,T|null,T][]){
  for(const [x,y,value] of arms)if((x===null||x===a)&&(y===null||y===b))return value;
  throw Error("unmatched enum pair");
}
function byte<T extends number>(n:T){
  if(!Number.isInteger(n)||n<0||n>255)throw RangeError("expected byte discriminant");
  return n;
}
export class Values<T extends number>{
  constructor(private data:Uint8Array){}
  index(i:number){
    const value=this.data[i];
    if(value===undefined)throw RangeError("index out of bounds");
    return value as T;
  }
  set(i:number,x:T){
    if(!Number.isSafeInteger(i)||i<0||i>=this.data.length)throw RangeError("index out of bounds");
    this.data.set([byte(x)],i);
  }
  slice(start:number,end:number){
    if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||start>end||end>this.data.length)
      throw RangeError("slice index out of bounds");
    return Array.from(this.data.slice(start,end)) as T[];
  }
}
export function vec<T extends number>(value:T,length:number){
  if(!Number.isSafeInteger(length)||length<0)throw RangeError("invalid vector length");
  return new Values<T>(new Uint8Array(length).fill(byte(value)));
}
