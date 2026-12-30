import {$String as MutableString} from "./std-lines";

function capacity(size:number){
  if(!Number.isSafeInteger(size)||size<0||size>0xffffffff)throw RangeError("invalid capacity");
}
// Rust vec![expr; n] evaluates expr once, even for zero, then clones all
// but the last entry. A repeated shared reference retains its identity.
export function repeatVec<T>(v:T,n:number){
  capacity(n);
  const out:T[]=[];
  for(let i=0;i<n;i++)out.push(v);
  return out;
}
export function repeatRows<T>(v:T[],n:number){
  capacity(n);
  const out:T[][]=[];
  for(let i=1;i<n;i++)out.push(v.slice());
  if(n)out.push(v);
  return out;
}
// IndexVec computes the key before extending the underlying Vec.
export function pushIndexed<I extends number,T>(values:import("./collections").IndexVec<I,T>,v:T,max:number):I{
  if(!Array.isArray(values))throw TypeError("expected mutable index vector");
  const next=values.length;
  if(next>max)throw RangeError("index out of range");
  values.push(v);
  return next as I;
}
export class $String extends MutableString{
  static override new(){return new $String();}
  static override from(text:string){return new $String(text);}
  static with_capacity(size:number){capacity(size);return new $String();}
  extend(values:Iterable<string>){for(const value of values)this.text+=value;}
  // Rust offsets address UTF-8 bytes. A split in the middle of a scalar
  // fails before modifying the destination.
  private index(offset:number){
    if(offset===0)return 0;
    let at=0,bytes=0;
    while(at<this.text.length){
      const cp=this.text.codePointAt(at)!;
      bytes+=cp<128?1:cp<0x800?2:cp<0x10000?3:4;
      at+=cp>0xffff?2:1;
      if(bytes===offset)return at;
      if(bytes>offset)break;
    }
    throw RangeError("not a UTF-8 boundary");
  }
  truncate(bytes:number){
    if(bytes<Buffer.byteLength(this.text))this.text=this.text.slice(0,this.index(bytes));
  }
  insert(at:number,ch:string){this.insert_str(at,ch);}
  insert_str(offset:number,part:string){
    const at=this.index(offset);
    this.text=this.text.slice(0,at)+part+this.text.slice(at);
  }
  remove(offset:number){
    const at=this.index(offset);
    if(at===this.text.length)throw RangeError("remove at end of String");
    const end=at+(this.text.codePointAt(at)!>0xffff?2:1),part=this.text.slice(at,end);
    this.text=this.text.slice(0,at)+this.text.slice(end);
    return part;
  }
  split_off(offset:number){
    const at=this.index(offset),tail=this.text.slice(at);
    this.text=this.text.slice(0,at);
    return tail;
  }
  pop():string|null{
    const n=this.text.length;
    if(!n)return null;
    const last=this.text.charCodeAt(n-1);
    const begin=n-(last>=0xdc00&&last<=0xdfff?2:1);
    const value=this.text.slice(begin);
    this.text=this.text.slice(0,begin);
    return value;
  }
}
// JS splice clamps an out-of-bounds start. Vec insert, remove and
// split_off must reject it without changing the original sequence.
export namespace vecOps{
  function check<T>(items:T[],index:number,end=false){
    if(!Number.isSafeInteger(index)||index<0||index>=items.length+Number(end))
      throw RangeError("index outside vector");
  }
  export function insert<T>(items:T[],index:number,item:T){
    check(items,index,true);
    items.splice(index,0,item);
  }
  export function remove<T>(items:T[],index:number):T{
    check(items,index);
    return items.splice(index,1)[0];
  }
  export function swap_remove<T>(items:T[],index:number):T{
    check(items,index);
    const old=items[index],tail=items.pop()!;
    if(index<items.length)items.splice(index,1,tail);
    return old;
  }
  export function swap<T>(items:T[],i:number,j:number){
    check(items,i);check(items,j);
    const first=items.splice(i,1,items[j])[0];
    items.splice(j,1,first);
  }
  export function truncate<T>(items:T[],length:number){if(length<items.length)items.splice(length);}
  export function resize<T>(items:T[],length:number,item:T){
    capacity(length);
    truncate(items,length);
    while(items.length<length)items.push(item);
  }
  export function split_off<T>(items:T[],index:number){
    check(items,index,true);
    return items.splice(index);
  }
  export function append<T>(items:T[],tail:T[]){
    if(tail===items)throw Error("cannot append a vector to itself");
    for(const item of tail)items.push(item);
    tail.splice(0);
  }
  export function retain<T>(items:T[],keep:(item:T)=>boolean){
    let to=0,from=0;
    for(const item of items){
      if(keep(item)){
        if(from!==to)items.splice(to,1,item);
        to++;
      }
      from++;
    }
    items.splice(to);
  }
  function sameScalar(a:unknown,b:unknown){
    switch(typeof a){
      case "string":return typeof b==="string"&&a===b;
      case "number":return typeof b==="number"&&a===b;
      case "bigint":return typeof b==="bigint"&&a===b;
      case "boolean":return typeof b==="boolean"&&a===b;
      default:throw TypeError("expected scalar vector");
    }
  }
  export function dedup<T>(items:T[]){
    let to=0,from=0;
    for(const item of items){
      if(!to||!sameScalar(items[to-1],item)){
        if(from!==to)items.splice(to,1,item);
        to++;
      }
      from++;
    }
    items.splice(to);
  }
}
export function replaceStr(input:string,pattern:string,replacement:string){
  // Replacement text is always literal. Empty patterns insert at Unicode
  // scalar boundaries, including both ends of an empty input only once.
  if(pattern.length)return input.split(pattern).join(replacement);
  let result=replacement;
  for(const ch of input)result+=ch+replacement;
  return result;
}
