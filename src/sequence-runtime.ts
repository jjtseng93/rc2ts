import {panic} from "./std-panic";

// This view owns the collected scalars. A successful split only moves one
// limit, leaving both the character data and all subsequent indexing O(1).
export function chars(text:string){
  const data:string[]=[];
  for(const scalar of text)data.push(scalar);
  return new Scalars(data);
}
class Scalars{
  constructor(private readonly data:string[],private start=0,private end=data.length){}
  at(i:number){
    if(i<0||i>=this.len())throw RangeError("character index out of bounds");
    return this.data[this.start+i];
  }
  len(){return this.end-this.start;}
  first(){return this.at(0);}
  last(){return this.at(this.len()-1);}
  split_first(){this.start++;}
  split_last(){this.end--;}
}

export function assert_ne<T extends number|string|boolean|null>(a:T,b:T){
  if(a===b)panic("assert_ne failed");
}
export const cmp=Math;
// Dense rows only contain exact, non-negative JS slice lengths and their
// sentinel. No generic Rust integer is stored in a floating point vector.
export function vec(value:number,len:number){
  const data=new Float64Array(len);data.fill(value);return data;
}
export function range(end:number){
  const data=new Float64Array(end+1);
  for(let i=0;i<=end;i++)data[i]=i;
  return data;
}

export function anyIndex(end:number,test:(i:number)=>boolean){
  for(let i=0;i<end;i++)if(test(i))return true;
  return false;
}
