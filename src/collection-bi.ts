// Non-null payloads use null for None. A mapped slice is pulled from either
// end and only evaluates its mapper for elements that are actually consumed.
export interface NextCursor<T>{next():T|null}
export interface SizedCursor<T> extends NextCursor<T>{
  len():number;
  size_hint():[number,number];
}
export interface DoubleCursor<T> extends NextCursor<T>,Iterable<T>{
  next_back():T|null;
  rev():SizedCursor<T>&DoubleCursor<T>;
}
export class SliceView<T extends {}>{
  constructor(private readonly values:readonly T[]){}
  iter(){return new SliceIter(this.values);}
}
class SliceIter<T extends {}>{
  constructor(private readonly values:readonly T[]){}
  map<U extends {}>(project:(x:T)=>U):SizedCursor<U>&DoubleCursor<U>{return new BiIter(this.values,0,this.values.length,false,project);}
}
class BiIter<T extends {},U extends {}> implements SizedCursor<U>,DoubleCursor<U>{
  constructor(private readonly values:readonly T[],private lo:number,private hi:number,
              private readonly reversed:boolean,private readonly project:(value:T)=>U){}
  len(){return this.hi-this.lo;}
  size_hint():[number,number]{return [this.len(),this.len()];}
  private pull(back:boolean){
    if(this.lo===this.hi)return null;
    return this.project(this.values[back?--this.hi:this.lo++]);
  }
  next(){return this.pull(this.reversed);}
  next_back(){return this.pull(!this.reversed);}
  rev(){return new BiIter(this.values,this.lo,this.hi,!this.reversed,this.project);}
  *[Symbol.iterator](){for(let item=this.next();item!==null;item=this.next())yield item;}
}
