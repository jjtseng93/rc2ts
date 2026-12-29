// A small enum tag and an unsigned 32-bit payload fit in a JS safe
// integer. Entry equality must not depend on variant object identity.
interface Key {readonly tag:number;readonly vid:number}
export enum TaggedEntry {Occupied,Vacant}
class Slot<V extends object>{
  readonly tag:TaggedEntry;
  constructor(private readonly map:Map<number,V>,private readonly key:number,private readonly value:V|undefined){
    this.tag=value===undefined?TaggedEntry.Vacant:TaggedEntry.Occupied;
  }
  get(){
    if(this.value===undefined)throw Error("vacant entry");
    return this.value;
  }
  insert(value:V){
    if(this.value!==undefined||this.map.has(this.key))throw Error("occupied entry");
    this.map.set(this.key,value);
  }
}
export class TaggedMap<K extends Key,V extends object>{
  private readonly values=new Map<number,V>();
  static default<K extends Key,V extends object>(){return new TaggedMap<K,V>()}
  entry(k:K){
    if(!Number.isInteger(k.tag)||k.tag<0||k.tag>0x1f_ffff||!Number.isInteger(k.vid)||k.vid<0||k.vid>0xffff_ffff)
      throw RangeError("invalid tag or index");
    const key=k.tag*0x1_0000_0000+k.vid;
    return new Slot(this.values,key,this.values.get(key));
  }
}
