// Native storage for operations that expose membership only. Raw word
// access, serialization and hashing would require Rust's exact word layout.
export class DenseBitSet<T extends number>{
  private words:Uint32Array;
  private constructor(private domain:number){
    const domain_size=domain;
    if(!Number.isSafeInteger(domain_size)||domain_size<0)throw RangeError("invalid bit set domain");
    this.words=new Uint32Array(Math.ceil(domain_size/32));
  }
  domain_size(){return this.domain;}
  static new_empty<T extends number>(domain_size:number){return new DenseBitSet<T>(domain_size);}
  static new_filled<T extends number>(domain_size:number){
    const set=new DenseBitSet<T>(domain_size);
    const words=set.words,tail=domain_size%32;
    words.fill(0xffff_ffff);
    if(tail!==0)words[words.length-1]=0xffff_ffff>>>(32-tail);
    return set;
  }
  clone(){
    const set=new DenseBitSet<T>(this.domain);
    set.words.set(this.words);
    return set as this;
  }
  clone_from(other:DenseBitSet<T>){
    if(this.words.length!==other.words.length)this.words=other.words.slice();
    else this.words.set(other.words);
    this.domain=other.domain;
  }
  union_not(other:DenseBitSet<T>){
    if(this.domain!==other.domain)throw RangeError("bit set domain mismatch");
    const words=this.words,tail=this.domain%32;
    for(let i=0;i<this.words.length;i++)words[i]|=~other.words[i];
    if(tail!==0)words[words.length-1]&=0xffff_ffff>>>(32-tail);
  }
  is_empty(){
    for(let i=0;i<this.words.length;i++)if(this.words[i]!==0)return false;
    return true;
  }
  // GenKill aliases removal for dense index sets. Emitters verify the
  // actual impl before enabling the method on an analysis domain.
  gen_(value:T){this.insert(value);}
  kill(value:T){this.remove(value);}
  remove(value:T){
    this.check(value);
    const index=Math.floor(value/32),word=this.words[index];
    const next=(word&~(1<<(value%32)))>>>0;
    this.words[index]=next;
    return next!==word;
  }
  private check(value:T){
    if(!Number.isSafeInteger(value)||value<0||value>=this.domain)throw RangeError("bit index out of bounds");
  }
  debug(){
    const items:number[]=[];
    for(let i=0;i<this.domain;i++)if(this.contains(i as T))items.push(i);
    return "["+items.join(", ")+"]";
  }
  eq(other:DenseBitSet<T>){
    if(this.domain!==other.domain)return false;
    for(let i=0;i<this.words.length;i++)if(this.words[i]!==other.words[i])return false;
    return true;
  }
  count(){
    let n=0;
    for(let i=0;i<this.words.length;i++){
      let word=this.words[i];
      while(word!==0){word&=word-1;n++;}
    }
    return n;
  }
  contains(value:T){
    this.check(value);
    const index=Number(value);
    return (this.words[Math.floor(index/32)]&(1<<(index%32)))!==0;
  }
  insert(value:T){
    this.check(value);
    const index=Math.floor(value/32),word=this.words[index];
    // The high bit of a JS bitwise expression is signed. Normalize it
    // before comparing to avoid reporting a second insertion as a change.
    const next=(word|(1<<(value%32)))>>>0;
    this.words[index]=next;
    return next!==word;
  }
  *iter(){
    for(let i=0;i<this.words.length;i++){
      let word=this.words[i];
      while(word!==0){
        const bit=31-Math.clz32(word & -word);
        word&=word-1;
        yield (i*32+bit) as T;
      }
    }
  }
}

export function equalBits<I extends number>(a:DenseBitSet<I>,b:DenseBitSet<I>){
  if(!a.eq(b))throw Error("bit sets differ");
}
