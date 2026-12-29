import {Iterator} from "./collection-map";

// A copied slice followed by zero, one or two optional numeric entries.
// Keep the absent value distinct from block zero.
export type Option<T>=T|null;
export const Option={
    into_iter<T extends number>(first:Option<T>){
        return new Once(first);
    }
};
class Once<T extends number>{
    constructor(private first:Option<T>){}
    chain(second:Option<T>){
        const values:T[]=[];
        if(this.first!==null)values.push(this.first);
        if(second!==null)values.push(second);
        return values;
    }
}
export class Slice<T extends number>{
    constructor(private first:T){}
    iter(){return this;}
    copied(){return this;}
    chain(tail:readonly T[]){return new Iterator([this.first,...tail]);}
}
export function from_ref<T extends number>(v:T){return new Slice(v);}
