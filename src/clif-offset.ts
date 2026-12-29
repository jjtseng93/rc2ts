// cranelift_codegen::ir::immediates::Offset32 is signed. Its fallible
// addition narrows the addend before computing the sum.
export type i64=bigint;
const fits=(n:bigint,bits:number)=>BigInt.asIntN(bits,n)===n;
class Narrow {
    constructor(private readonly n:bigint){}
    unwrap(){
        if(!fits(this.n,64))throw RangeError("out of range for i64");
        return this.n;
    }
}
export class i64Ops{
    static try_from(n:bigint){return new Narrow(n);}
    static checked_add(a:i64,b:i64){
        const n=a+b;
        return fits(n,64)?n:null;
    }
}
export const i64=i64Ops;

export class Offset32{
    private constructor(private readonly n:bigint){}
    static new(x:number){
        const n=BigInt(x);
        if(!fits(n,32))throw RangeError("out of range for Offset32");
        return new Offset32(n);
    }
    into(){return this.n;}
    try_add_i64(x:i64){
        if(!fits(x,32))return null;
        const sum=this.n+x;
        return fits(sum,32)?new Offset32(sum):null;
    }
}

// Offsets in Cranelift instructions are signed i32 immediates. Rust's
// final "as i32" retains only the low 32 bits of a usize displacement.
export function i32(offset:bigint){return Offset32.new(Number(BigInt.asIntN(32,offset)));}

export class MemFlagsData{
    readonly region=null;
    private constructor(readonly flags:{bits:number}){}
    // MachMemFlags::new() traps with HEAP_OUT_OF_BOUNDS, not trusted().
    static new(){return new MemFlagsData({bits:253<<7});}
    static trusted(){return new MemFlagsData({bits:1});}
    set_readonly(enabled:boolean){
        this.flags.bits=enabled?this.flags.bits|2:this.flags.bits&~2;
    }
}

export class ScalarEntries<K extends number|bigint,V extends {}>{
    private readonly table=new Map<K,V>();
    static default<K extends number|bigint,V extends {}>(){return new ScalarEntries<K,V>();}
    entry(key:K){
        const table=this.table;
        return {or_insert_with(f:()=>V){
            const prev=table.get(key);
            if(prev!==undefined)return prev;
            const next=f();
            table.set(key,next);
            return next;
        }};
    }
}
