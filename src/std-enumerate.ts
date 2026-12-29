// Iterator adapters for projections which use the methods of Option at
// the call site. ArrayIter keeps the position of an already consumed slice.
import type {ExactSizeIterator as Source} from "./compat";

export class IterOption<T extends {}>{
    constructor(readonly value:T|null){}
    is_none(){return this.value===null}
    unwrap_or(fallback:T){return this.value??fallback}
    map<U extends {}>(f:(x:T)=>U):IterOption<U>{
        return this.value===null?None:Some(f(this.value));
    }
}
export const None:IterOption<never>=Object.freeze(new IterOption<never>(null));
export function Some<T extends {}>(value:T){return new IterOption(value)}

// Slice indices need exact JS integers, and negative gaps are invalid.
export function sliceIndex(n:number){
    if(!Number.isSafeInteger(n)||n<0)throw RangeError("invalid slice index");
    return n;
}

export interface Iterator{readonly Item:{}}
type Item<I>=(I&Iterator)["Item"];

// The index and value generally have different types. Keep them in
// separate fields until map returns the caller's result.
class Enumerated<T extends {}>{
    constructor(private readonly index:number,private readonly elem:T|null){}
    map<U extends {}>(f:(i:number,elem:T)=>U):IterOption<U>{
        return this.elem===null?None:Some(f(this.index,this.elem));
    }
}
export class Enumerate<I>{
    private index=0;
    constructor(private readonly input:Source<Item<I>>){}
    next(){
        const elem=this.input.next(),index=this.index;
        if(elem!==null)this.index++;
        return new Enumerated<Item<I>>(index,elem);
    }
    size_hint():[number,IterOption<number>]{
        const len=this.input.len();
        return [len,Some(len)];
    }
}

export class ExactSizeIterator<T extends {} = {}> implements Iterator{
    declare readonly Item:T;
    constructor(private readonly input:Source<T>){}
    len(){return this.input.len()}
    enumerate(){return new Enumerate<this>(this.input)}
}
