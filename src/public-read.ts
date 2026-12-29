// Runtime representation for tagged values and already checked slice reads.
// Only the generic containers and primitive byte operations live here. The
// generated readers select signedness, target byte order and pad direction.
type Variant<T>={[K in keyof T]:{readonly kind:K;readonly fields:T[K]}}[keyof T];
export class Enum<T>{
    readonly kind:keyof T;
    readonly value:T[keyof T];
    constructor(v:Variant<T>){this.kind=v.kind;this.value=v.fields;}
    is<K extends keyof T>(k:K):this is this&{value:T[K]}{return this.kind===k;}
}

export type Option<T>=T|null;
class Success<T>{
    readonly ok=true;
    constructor(readonly value:T){}
}
export type Result<T,E>=Success<T>|{ok:false;error:E};
export function Ok<T>(value:T){return new Success(value);}

// There is a single, non-escaping &mut slice of a local zeroed buffer.
// Retain the bounds on the owner instead of allocating a separate view.
class Bytes{
    readonly data:Uint8Array;
    private offset=0;
    private size=0;
    constructor(readonly n:number){this.data=new Uint8Array(n);}
    to(end:number){
        if(end>this.n||end<0)throw RangeError("slice end");
        this.offset=0;
        this.size=end;
        return this;
    }
    from(start:number){
        if(start<0||start>this.n)throw RangeError("slice start");
        this.offset=start;
        this.size=this.n-start;
        return this;
    }
    put(data:Uint8Array){
        if(data.byteLength!==this.size)throw RangeError("read length");
        for(let i=0;i<this.size;i++)this.data[i+this.offset]=data[i];
    }
}
export class Read {
    constructor(readonly bytes:Uint8Array){}
    len(){return this.bytes.byteLength;}
    zero(n:number){return new Bytes(n);}
    read_exact(b:Bytes){b.put(this.bytes);}
}
class Int{
    constructor(readonly signed:boolean){}
    readonly width=16;
    private read(b:Bytes,little:boolean){
        const v=new DataView(b.data.buffer,b.data.byteOffset,b.data.byteLength);
        const hi=v.getBigUint64(little?8:0,little);
        const lo=v.getBigUint64(little?0:8,little);
        const word=(hi<<64n)|lo;
        return this.signed?BigInt.asIntN(128,word):word;
    }
    from_le_bytes(b:Bytes){return this.read(b,true);}
    from_be_bytes(b:Bytes){return this.read(b,false);}
}
export function size_of(t:Int){return t.width;}
export type u128=bigint;
export type i128=bigint;
export const u128=new Int(false);
export const i128=new Int(true);

// FnOnce dispatch with separate result slots for the three return shapes.
// A single generic borrow scope can call any of these closures exactly once.
export type FnOnce<F>={m:F}|{f:F}|{v:F};
class Reply<R>{m?:R;f?:R;v?:R;}
export function call<A,B,R>(f:FnOnce<(a:A,b:B)=>R>,a:A,b:B){
    const r=new Reply<R>();
    if("m" in f)r.m=f.m(a,b);
    else if("f" in f)r.f=f.f(a,b);
    else r.v=f.v(a,b);
    return r;
}
