// Native storage for operations that expose membership only. Raw word
// access, serialization and hashing would require Rust's exact word layout.
export class DenseBitSet<T extends number>{
  private readonly words:Uint32Array;
  private constructor(private readonly domain_size:number){
    if(!Number.isSafeInteger(domain_size)||domain_size<0)throw RangeError("invalid bit set domain");
    this.words=new Uint32Array(Math.ceil(domain_size/32));
  }
  static new_empty<T extends number>(domain_size:number){return new DenseBitSet<T>(domain_size);}
  private check(value:T){
    if(!Number.isSafeInteger(value)||value<0||value>=this.domain_size)throw RangeError("bit index out of bounds");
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
    return (this.words[Math.floor(value/32)]&(1<<(value%32)))!==0;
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
