// JS backing for the common IndexSlice methods and the Rust standard
// library operations used by a caller sorting a vector by index.
export {DenseBitSet} from "./bit_set";
export type mut<T>=T & {-readonly [K in keyof T]:T[K]};
export class Cow<T>{
    private mutable?:T[];
    private constructor(private borrowed:readonly T[]){}
    static Borrowed<T>(slice:readonly T[]){return new Cow(slice);}
    len(){return this.borrowed.length;}
    get(i:number){return this.mutable?this.mutable[i>>>0]:this.borrowed[i>>>0];}
    to_mut():T[]{if(!this.mutable){const out:T[]=[];for(let i=0;i<this.borrowed.length;i++)out.push(this.borrowed[i>>>0]);this.mutable=out;}return this.mutable;}
    set(i:number,item:T){this.to_mut().splice(i,1,item);}
    owned(){return this.mutable;}
}
export type Idx=number;
function key<I extends number>(n:number):I{
    if(!Number.isSafeInteger(n)||n<0||n>0xffff_ffff)throw RangeError("index overflow");
    return n as I;
}
export const Idx={new:key,index(x:number){return x;}};
export type u128=bigint;
export const u128=BigInt;
export function debug_assert_eq(a:bigint,b:bigint,msg="assertion failed",self?:{debug():string}){
    if(a!==b)throw Error(self?msg.replace("{self:?}",self.debug()):msg);
}

export function range(start:number,end:bigint){
    return new Totals(BigInt(start),end);
}
class Totals{
    constructor(private start:bigint,private stop:bigint){}
    sum<T extends bigint>(){
        const count=this.stop-this.start;
        return count>0n?(this.start+this.stop-1n)*count/2n:0n;
    }
}
class Numeric<T extends Idx>{
    constructor(private ordered:Uint32Array,private end:number){}
    is_sorted(){
        for(let i=1;i<this.end;i++)if(this.ordered[i-1]>this.ordered[i])return false;
        return true;
    }
    map(f:(x:T)=>bigint){
        return new Sum(()=>{
            let total=0n;
            for(let i=0;i<this.end;i++)total+=f(this.ordered[i] as T);
            return total;
        });
    }
}
class Sum{
    constructor(private total:()=>bigint){}
    sum<B extends bigint>(){return this.total();}
}
export class IndexSlice<I extends Idx,J extends Idx>{
    private ordinal=new Uint32Array(0);
    private rowCount=0;
    static from_elem_n<I extends Idx,J extends Idx>(value:J,count:number){
        const v=new IndexSlice<I,J>(); for(let i=0;i<count;i++)v.push(value);return v;
    }
    debug(){let out="[";for(let i=0;i<this.rowCount;i++)out+=(i?", ":"")+this.ordinal[i];return out+"]";}
    len(){return this.rowCount;}
    push(x:J){
        if(this.rowCount===this.ordinal.length){
            const next=new Uint32Array(this.rowCount*2+1);
            next.set(this.ordinal);
            this.ordinal=next;
        }
        this.ordinal[this.rowCount]=key(x);
        return key<I>(this.rowCount++);
    }
    private checked(i:I){
        if(key(i)>=this.len())throw RangeError("index out of bounds");
        return i;
    }
    at(i:I){return this.ordinal[this.checked(i)] as J;}
    set(i:I,v:J){this.ordinal[this.checked(i)]=key(v);}
    iter(){return new Numeric<J>(this.ordinal,this.rowCount);}
    iter_enumerated(){
        const out:[I,J][]=[];
        for(let i=0;i<this.rowCount;i++)out.push([key<I>(i),this.ordinal[i] as J]);
        return out;
    }
}
export class Rows<I extends Idx,T>{
    constructor(private elements:T[]){}
    indices(){const a:I[]=[];for(let i=0;i<this.elements.length;i++)a.push(key<I>(i));return a;}
    push(x:T){return key<I>(this.elements.push(x)-1);}
    len(){return this.elements.length;}
    at(i:I){
        if(key(i)>=this.len())throw RangeError("index out of bounds");
        return this.elements[i>>>0];
    }
    iter_enumerated(){
        const rows:{index:I,value:T}[]=[];
        for(let i=0;i<this.len();i++)rows.push({index:key<I>(i),value:this.at(key<I>(i))});
        return rows;
    }
    take(){
        const data=this.elements;
        this.elements=[];
        return new Rows<I,T>(data);
    }
    into_iter_enumerated(){return new Enumerate<I,T>(this.elements);}
    set(rows:T[]){this.elements=rows;}
}
class Enumerate<I extends Idx,T>{
    constructor(private elements:T[]){}
    collect(){return new Enumerated<I,T>(this.elements.map((v,i):[I,T]=>[key<I>(i),v]));}
}
class Enumerated<I extends Idx,T>{
    constructor(private values:[I,T][]){}
    sort_by_key(fn:(item:[I,T])=>number){this.values.sort((a,b)=>fn(a)-fn(b));}
    into_iter(){return this;}
    map<U>(fn:(item:[I,T])=>U){return new MoveMap(()=>this.values.map(fn));}
}
class MoveMap<U>{
    constructor(private transfer:()=>U[]){}
    collect(){return this.transfer();}
}
export const std={mem:{take<I extends Idx,T>(rows:Rows<I,T>){return rows.take();}}};
export const usize={inclusive(a:number,b:number){
    return Array.from({length:b-a+1},(_,i)=>a+i);
}};

export class CopyIndices<I extends Idx,T extends {push(x:I):number}>{
    constructor(private raw:readonly I[],private ctor:new()=>T){}
    iter(){return this;}
    copied(){return this;}
    collect(){const v=new this.ctor();for(let i=0;i<this.raw.length;i++)v.push(this.raw[i>>>0]);return v;}
}
export { variant, matchesPayload as matches } from "./collections";
export { type Cases, Option, Some, None, type bool, unreachable, assert_eq } from "./compat";
export type usize=number;
export function assert_enum(x:object){
    if(!x||typeof x!=="object")throw TypeError("invalid enum");
}
