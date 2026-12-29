// Narrow adapter for gimli 0.33.0's fallible Writer. A failed ? leaves
// the method as WriterError. An unwrap changes only that error to a panic.
// Keep the immutable variant payload separate from the thrown token.
// Passing the cause across a JS Error boundary must not expose writable data.
const messages=new WeakMap<WriterError,string>();
export class WriterError{
    get message(){return messages.get(this)!;}
    constructor(message:string){messages.set(this,message);}
}
export function writerPanic(e:unknown):never{
    if(e instanceof WriterError)throw new Error("writer unwrap failed",{cause:e});
    throw e;
}
export function writerError(message:string):never{throw new WriterError(message);}
export type u64=bigint;
export type usize=number;
export type Option<T>=T|null;
export const None=null;
export type Vec<T>=T[];
export const LittleEndian=true;
export type LittleEndian=true;
export enum Format{Dwarf64=8,Dwarf32=4}
export type Encoding={address_size:number,format:Format,version:number};
export type Address={Constant:u64}|{Symbol:{symbol:bigint,addend:bigint}};
export function assert(ok:boolean,message="assertion failed"):asserts ok{if(!ok)throw Error(message);}
export function u64(n:number|bigint){
    if(typeof n==="number"&&!Number.isSafeInteger(n))throw RangeError("usize out of range");
    const v=BigInt(n);
    if(v<0n||v>0xffff_ffff_ffff_ffffn)throw RangeError("invalid u64");
    return v;
}
export function i64(n:bigint){return BigInt(BigInt.asIntN(64,n));}

function leb(n:bigint,signed:boolean){
    const bytes:number[]=[];
    for(;;){
        let byte=Number(n&127n);
        n>>=7n;
        const done=signed?(byte&64?n===-1n:n===0n):n===0n;
        bytes.push(done?byte:byte|128);
        if(done)return new Uint8Array(bytes);
    }
}

export namespace gimli{
    export class DwEhPe{
        application(){return this._0&0x70;}
        format(){return this._0&15;}
        constructor(readonly _0:number){assert((_0&255)===_0,"invalid pointer encoding");}
    }
    export namespace leb128.write{
        export function uleb128_size(value:u64){return BigInt(leb(u64(value),false).length);}
        export function sleb128_size(value:bigint){return BigInt(leb(i64(value),true).length);}
    }
    export namespace write{
        export type Result<T>=T;
        export function unwrap(f:()=>void){
            try{f();}
            catch(e){writerPanic(e);}
        }
    }
}
export const DW_EH_PE_omit=new gimli.DwEhPe(0xff);
export const DW_EH_PE_uleb128=new gimli.DwEhPe(1);

export interface Sink{
    endian():boolean;
    len():number;
    write(bytes:Uint8Array):void;
    write_at(offset:number,bytes:Uint8Array):void;
}
export interface PointerSink extends Sink{
    write_eh_pointer(address:Address,eh_pe:gimli.DwEhPe,size:number):void;
}
export class Writer{
    private constructor(private readonly dry:Sink|null,private readonly output:Sink|null,private readonly pointers:PointerSink|null=null){}
    static relocating(output:PointerSink){return new Writer(null,null,output);}
    static measure(dry:Sink){return new Writer(dry,null);}
    static from(output:Sink){return new Writer(null,output);}
    endian(){if(this.pointers)return this.pointers.endian();return this.dry?this.dry.endian():this.output!.endian();}
    len(){if(this.pointers)return this.pointers.len();return this.dry?this.dry.len():this.output!.len();}
    write(bytes:Uint8Array){if(this.pointers)return this.pointers.write(bytes);if(this.dry)this.dry.write(bytes);else this.output!.write(bytes);}
    write_at(offset:number,bytes:Uint8Array){if(this.pointers)return this.pointers.write_at(offset,bytes);if(this.dry)this.dry.write_at(offset,bytes);else this.output!.write_at(offset,bytes);}
    write_u8(value:number){
        if((value&255)!==value)throw RangeError("invalid u8");
        this.write(new Uint8Array([value]));
    }
    write_uleb128(value:u64){this.write(leb(u64(value),false));}
    write_sleb128(value:bigint){
        if(value!==i64(value))throw RangeError("invalid i64");
        this.write(leb(value,true));
    }
    write_eh_pointer(address:Address,eh_pe:gimli.DwEhPe,size:number){
        if(this.pointers)return this.pointers.write_eh_pointer(address,eh_pe,size);
        if(!("Constant" in address))writerError("InvalidAddress");
        let value=u64(address.Constant);
        const how=eh_pe._0&0x70,format=eh_pe._0&15;
        if(how===0x10)value=(value-BigInt(this.len()))&0xffffffffffffffffn;
        else if(how!==0)writerError("UnsupportedPointerEncoding");
        this.write_eh_pointer_data(value,format,size);
    }
    write_eh_pointer_data(value:bigint,format:number,size:number){
        if(format===1)return this.write_uleb128(value);
        if(format===9)return this.write_sleb128(i64(value));
        if(format!==0){
            size=1<<((format&7)-1);
            if((format&7)<2||(format&7)>4)writerError("UnsupportedPointerEncoding");
        }
        if(size!==1&&size!==2&&size!==4&&size!==8)writerError("UnsupportedWordSize");
        if(format&8){
            if(i64(value)!==BigInt.asIntN(size*8,value))writerError("ValueTooLarge");
        }else if(value!==BigInt.asUintN(size*8,value))writerError("ValueTooLarge");
        const bytes=new Uint8Array(size);
        for(let i=0;i<size;i++){
            bytes[this.endian()?i:size-1-i]=Number(value&255n);
            value>>=8n;
        }
        this.write(bytes);
    }
}
