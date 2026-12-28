import {BorrowState} from "./host-clock";

// String comparisons follow UTF-8 byte order, including pairs of strings
// whose UTF-16 order differs. Integer comparisons retain all 64 bits.
export const cmp={
  compare(a:bigint,b:bigint){return a>b?1:a<b?-1:0;},
  utf8(a:string,b:string){return Buffer.compare(Buffer.from(a),Buffer.from(b));},
  max(a:bigint,b:bigint){return BigInt(a)>BigInt(b)?a:b;},
};
export function println(line?:string):void;
export function println(pattern:"{}",value:string):void;
export function println(line="",value?:string){console.log(value??line);}
export function matchGroups<T extends number>(key:T,[a,x]:[readonly T[],boolean],[b,y]:[readonly T[],boolean]){
  if(a.includes(key))return x;
  if(b.includes(key))return y;
  throw Error("invalid enum tag");
}
// This set takes ownership of acyclic records. Projection tuples contain
// every Rust field in declaration order so different JS property orders
// compare equal. A single string field narrows the candidates for equality.
// Stable sorting preserves this set's insertion order for ties. Rust does
// not specify FxHashSet iteration order.
type Borrow<T>=T extends object?{readonly [K in keyof T]:Borrow<T[K]>}:T;
type Key=readonly [string,...unknown[]];
export class RecordSet<T>{
  private readonly rows:T[]=[];
  private readonly keys=new Map<string,Key[]>();
  constructor(private readonly key:(v:T)=>Key){}
  insert(v:T){
    const key=this.key(v),name=key[0];
    let bucket=this.keys.get(name);
    if(!bucket){bucket=[];this.keys.set(name,bucket);}
    for(const prior of bucket)if(Bun.deepEquals(key,prior))return false;
    bucket.push(key);
    this.rows.push(v);return true;
  }
  iter(){return this.rows.slice() as Borrow<T>[];}
}
class Guard<T>{
  private active=true;
  constructor(private data:RecordSet<T>,private readonly write:boolean,private readonly release:()=>void){}
  insert(v:T){
    if(!this.active||!this.write)throw Error("invalid mutable borrow");
    return this.data.insert(v);
  }
  iter(){
    if(!this.active)throw Error("released lock");
    return this.data.iter();
  }
  [Symbol.dispose](){if(this.active){this.active=false;this.release();}}
}
export class RecordLock<T>{
  private readonly state=new BorrowState();
  constructor(private readonly keys:RecordSet<T>){}
  private acquire(write:boolean){
    return new Guard(this.keys,write,this.state.acquire());
  }
  borrow(){return this.acquire(false);}
  borrow_mut(){return this.acquire(true);}
}
export type ToString=string|{to_string():string};
export function to_string(v:ToString){return typeof v==="string"?v:v.to_string();}
