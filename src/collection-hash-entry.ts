// hashbrown callers supply both a table hash and an equality predicate.
// Collision chains keep entries distinct even when the hashes coincide.
// Map reindexes whole chains, so it never needs the pure rehash callback.
class Entry<T extends number> {
  private consumed=false;
  constructor(private table:HashTable<T>,private hash:bigint,private index:number){}
  get occupied(){return this.index>=0}
  insert(value:T){
    if(this.consumed)throw Error("consumed hash table entry");
    this.consumed=true;
    this.table.put(this.hash,this.index,value);
  }
}
export class HashTable<T extends number> {
  private heads=new Map<bigint,number>();
  private slots:T[]=[];
  private links:number[]=[];
  static with_capacity<T extends number>(n:number){
    if(!Number.isSafeInteger(n)||n<0||n>0x80000000)throw RangeError("capacity");
    return new HashTable<T>();
  }
  put(hash:bigint,i:number,value:T){
    if(i>=0)this.slots.splice(i,1,value);
    else {
      if(this.links.length>0x7fff_ffff)throw RangeError("table too large");
      this.links.push(Number(this.heads.get(hash)??-1));
      this.heads.set(hash,this.slots.length);
      this.slots.push(value);
    }
  }
  entry(hash:bigint,eq:(value:T)=>boolean,_reindex:(value:T)=>bigint){
    return new Entry<T>(this,hash,this.lookup(hash,eq));
  }
  private lookup(hash:bigint,eq:(value:T)=>boolean){
    for(let i=Number(this.heads.get(hash)??-1);i>=0;i=this.links[i|0]){
      if(eq(this.slots.at(i)!))return i;
    }
    return -1;
  }
  find(hash:bigint,eq:(value:T)=>boolean){
    const i=this.lookup(hash,eq);
    return i<0?null:this.slots.at(i)!;
  }
}
