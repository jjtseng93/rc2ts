// Borrowed iteration keeps the original map untouched. Compare bigint
// keys directly, without conversion to Number or signed subtraction.
type Pair<K,V>={hash:K,id:V};
class Collected<K,V> {
  constructor(readonly data:Pair<K,V>[]){}
  sort_by_key(read:(item:Pair<K,V>)=>bigint){
    this.data.sort((a,b)=>{
      const x=BigInt(read(a)),y=BigInt(read(b));
      return x<y?-1:x>y?1:0;
    });
  }
}
export class WordMap<K extends {inner:bigint},V> {
  private indices=new Map<bigint,Pair<K,V>>();
  private entries:Pair<K,V>[]=[];
  insert(hash:K,id:V){
    const old=this.indices.get(hash.inner);
    if(old===undefined){
      const item={hash,id};
      this.indices.set(hash.inner,item);
      this.entries.push(item);
      return undefined;
    }
    const previous=old.id;
    old.id=id;
    return previous;
  }
  iter(){return this}
  collect(){return new Collected(this.entries.slice())}
}
export class BorrowedOption<T extends {}>{
  constructor(private value:T|null){}
  as_ref(){return this}
  expect(message:string){
    if(this.value===null)throw Error(message);
    return this.value;
  }
}
export function byteRange(data:Uint8Array,start:number,end:number){
  start=Number(start);end=Number(end);
  if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end<start||end>data.length)
    throw RangeError("invalid byte range");
  return new Uint8Array(data.buffer,data.byteOffset+start,end-start);
}
