// Checked integer and byte operations for object writers. usize IDs from
// the compiler enter as bigint, with narrowing only at a u32 conversion.
export type u8=number;
export type Vec<T extends number>=Uint8Array;
export type bool=boolean;
export function bytes(value:string){return new Uint8Array(Buffer.from(value));}
class Narrow{
    readonly #input:bigint;
    constructor(input:bigint){this.#input=BigInt(input);}
    unwrap(){
        if(this.#input<0n||this.#input>0xffff_ffffn)throw RangeError("usize does not fit u32");
        return Number(this.#input);
    }
}
class Signed{
    readonly #input:bigint;
    constructor(input:bigint){this.#input=BigInt(input);}
    unwrap(){
        if(this.#input<0n||this.#input>0x7fff_ffff_ffff_ffffn)throw RangeError("u64 does not fit i64");
        return this.#input;
    }
}
export const u32={try_from(value:bigint){return new Narrow(value);}};
export const u64={
    from(offset:number){
        if((offset>>>0)!==offset)throw RangeError("invalid u32 offset");
        return BigInt(offset);
    }
};
export class IntegerOps{
    constructor(private readonly checked:boolean){}
    try_from(value:bigint){return new Signed(value);}
    add(a:bigint,b:bigint){
        if(BigInt.asIntN(64,b)!==b)throw RangeError("invalid i64 addend");
        const sum=BigInt(a)+BigInt(b),wrapped=BigInt(BigInt.asIntN(64,sum));
        if(this.checked&&wrapped!==sum)throw RangeError("i64 addition overflow");
        return wrapped;
    }
    mul(a:u8,b:u8){
        if((a&255)!==a||(b&255)!==b)throw RangeError("invalid byte");
        const product=a*b;
        if(this.checked&&product>255)throw RangeError("u8 multiplication overflow");
        return product&255;
    }
}

class Borrowed<T>{
    constructor(private readonly item:T|undefined){}
    value(){return this.item;}
    unwrap(){if(this.item===undefined)throw Error("missing section");return this.item;}
}
export class FxHashMap<K,V>{
    private readonly data=new Map<K,V>();
    insert(id:K,value:V){this.data.set(id,value);}
    get(id:K){return new Borrowed(this.data.get(id));}
}
