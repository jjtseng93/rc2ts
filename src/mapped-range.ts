// The consuming 0..len map never allocates a length-sized array. The
// interner controls when to pull an element and owns the iterator.
class Range {
  constructor(private start:bigint,private readonly end:bigint){}
  *map<T>(f:(index:bigint)=>T){
    while(this.start<this.end)yield f(this.start++);
  }
}
export function range(end:bigint){
  if(end<0n||end>0xffff_ffff_ffff_ffffn)throw RangeError("invalid usize range");
  return new Range(0n,end);
}
