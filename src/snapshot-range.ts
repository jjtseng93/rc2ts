import {Vec} from "./linked";

import {Key} from "./collection-indexed";

export class IndexKey<K extends number> extends Key<K>{
  from_index(i:number){return this.new(i);}
}

// Half-open ranges over checked newtype indices. The caller keeps one
// independent copy while the other is mapped into its collected vector.
export class Range<T extends number>{
  constructor(readonly start:T,readonly end:T){}
  clone(){return new Range(this.start,this.end);}
  contains(this:Range<number>,index:number){return index>=this.start&&index<this.end;}
  is_empty(this:Range<number>){return this.start>=this.end;}
  map<U>(read:(index:T)=>U){
    const result=Vec.new<U>();
    for(let index=this.start;index<this.end;index++)result.push(read(index));
    return result;
  }
}
