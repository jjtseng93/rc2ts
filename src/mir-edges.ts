// Backing storage for indexed MIR rows. A mutable view and an immutable
// slice share the same array. Indexing uses Rust's nonnegative range.
import {Iterator,usize} from "./collection-map";
import type {NextCursor} from "./collection-bi";

export interface IndexSlice<I,T extends object>{
    at(index:I):T;
    len():number;
}
export interface IndexVec<I extends number,T extends object> extends IndexSlice<I,T>{
    push(item:T):number;
    iter_enumerated():{index:I;value:T}[];
}
export const IndexVec = {
    new<T extends object>(){return new Rows<T>();},
    from_elem<T extends object,U extends {clone():U}>(seed:U,rows:IndexSlice<number,T>){
        const out=new Filled<U>();
        for(let i=0;i<rows.len();i++)out.push(seed.clone());
        return out;
    },
};
class Rows<T extends object>{
    private rows:T[]=[];
    at(index:number){
        return this.rows.at(usize(index))??fail();
    }
    push(item:T){return this.rows.push(item)-1;}
    len(){return this.rows.length;}
    iter_enumerated(){
        const out:{index:number,value:T}[]=[];
        for(let i=0;i<this.rows.length;i++)out.push({index:i,value:this.rows[i]});
        return out;
    }
}

class Filled<T extends object>{
    private copies:T[]=[];
    at(index:number){
        return this.copies.at(usize(index))??fail();
    }
    push(item:T){return this.copies.push(item)-1;}
    len(){return this.copies.length;}
    iter_enumerated(){
        const out:{index:number,value:T}[]=[];
        for(let i=0;i<this.copies.length;i++)out.push({index:i,value:this.copies[i]});
        return out;
    }
}

export class SmallVec<A extends [number,number]>{
    private values:A[0][]=[];
    static new<A extends [number,number]>(){return new SmallVec<A>();}
    clone(){
        const out=new SmallVec<A>();
        out.values=this.values.slice();
        return out;
    }
    push(v:A[0]){this.values.push(v);}
    iter(){return new Iterator(this.values);}
}
export class Vec<T>{
    private items:T[]=[];
    deref(){return this.items;}
    reverse(){this.items.reverse();}

    static collect<T extends {}>(source:NextCursor<T>){
        const vec=new Vec<T>();
        for(let x=source.next();x!==null;x=source.next())vec.items.push(x);
        return vec;
    }
}

function fail():never{throw RangeError("out of range");}
