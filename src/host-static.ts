export {black_box,assert_eq} from "./std-checked";
export type i32=number;
export function i32(value:number){
    if((value|0)!==value)throw RangeError("attempt to add with overflow");
    return value;
}
export function wrapping(value:number){return value|0;}
export function assert(value:boolean){if(!value)throw Error("assertion failed");}

// Only whole scalar objects are supported. A raw pointer has the identity
// of the storage cell; no numeric address or host memory is exposed.
export class ptr<T>{
    constructor(private readonly value:T){}
    read(){return this.value;}
    static mut<T>(v:T){return {v};}
    static eq<T>(a:ptr<T>,b:ptr<T>){return a===b;}
}

// Only a complete void leaf consisting of a single return is accepted.
// Other machine instructions are not evaluated or passed to an assembler.
export function naked_asm(instruction:"ret"):void{
    if(instruction==="ret")return;
    throw Error("unsupported leaf instruction");
}

// The C adapter exposes byte views. Both supported targets have
// little-endian i32 at the imported symbol's address.
export function read(bytes:Buffer|undefined):i32{
    if(!bytes)throw Error("unresolved C symbol dereference");
    if(bytes.length<4)throw RangeError("truncated C i32");
    return bytes.readInt32LE(0);
}

// Rust i64 as i32 discards upper bits before converting to Number.
export function toI32(value:bigint):i32{
    return Number(BigInt.asIntN(32,value));
}
