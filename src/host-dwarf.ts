// External gimli 0.33.0 APIs for an in-memory EndianVec. A JIT address
// stays an unsigned value, never a pointer into Bun's heap.
import {gimli as base, Writer as Scalar,writerPanic,writerError,u64, type Sink} from "./host-gimli";
export {assert,type Address,type usize,type Vec,u64} from "./host-gimli";
export type Result<T>=T;
export type u8=number;
export type RunTimeEndian=boolean;
export namespace cranelift_jit {
    export interface JITModule{
        get_address(name:{User:{namespace:number,index:number}}):bigint;
    }
}
export namespace gimli{
    export const DW_AT_ranges=0x55;
    export const DW_EH_PE_absptr=0;
    export const DW_EH_PE_pcrel=0x10;
    export const DW_EH_PE_sdata4=0x0b;
    export const DW_EH_PE_sdata8=0x0c;
    export import DwEhPe=base.DwEhPe;
    export namespace write{
        export function unwrap(f:()=>void){
            try{f();}catch(e){writerPanic(e);}
        }
        export const Error={
            UnsupportedPointerEncoding(eh_pe:DwEhPe){
                return writerError("UnsupportedPointerEncoding("+eh_pe._0+")");
            }
        };
    }
}
export const AttributeValue={
    RangeListRef<T>(id:T){return {RangeListRef:id};}
};

export class EndianVec<E extends RunTimeEndian> implements Sink{
    private bytes:Uint8Array=new Uint8Array();
    private length=0;
    private constructor(private readonly little:E){}
    static new<E extends RunTimeEndian>(endian:E){return new EndianVec(endian);}
    endian(){return this.little;}
    len(){return this.length;}
    slice(){return this.bytes.subarray(0,this.length);}
    take(){
        const result=this.slice();
        this.length=0;
        this.bytes=new Uint8Array();
        return result;
    }
    into_vec(){return this.take();}
    write(data:Uint8Array){
        const end=this.length+data.length;
        if(end>this.bytes.length){
            const next=new Uint8Array(Math.max(16,end,this.bytes.length*2));
            next.set(this.bytes);
            this.bytes=next;
        }
        this.bytes.set(data,this.length);
        this.length=end;
    }
    write_at(offset:number,data:Uint8Array){
        if(!Number.isSafeInteger(offset)||offset<0||offset>this.length)writerError("OffsetOutOfBounds");
        if(offset+data.length>this.length)writerError("LengthOutOfBounds");
        this.bytes.set(data,offset);
    }
    write_udata_at(offset:number,val:bigint,size:number){
        const temp=EndianVec.new(this.endian());
        Scalar.from(temp).write_eh_pointer_data(u64(val),0,size);
        this.write_at(offset,temp.slice());
    }
}

export abstract class Writer{
    abstract readonly writer:EndianVec<RunTimeEndian>;
    write_udata(val:bigint,size:number){Scalar.from(this.writer).write_eh_pointer_data(u64(val),0,size);}
    write_udata_at(offset:number,val:bigint,size:number){this.writer.write_udata_at(offset,val,size);}
    write_eh_pointer_data(val:bigint,format:number,size:number){
        Scalar.from(this.writer).write_eh_pointer_data(u64(val),format,size);
    }
}

// The only seed passed from a debug-context implementation is a newly
// constructed writer. It must have no bytes or pending relocations.
export class SectionSet<T>{
    private readonly data=new Map<number,T>();
    constructor(private readonly order:number[],fresh:()=>T,last:T){
        for(let i=0;i<order.length;i++)this.data.set(order[i],i===order.length-1?last:fresh());
    }
    get(id:number){return this.data.get(id);}
    get_mut(id:number){return this.data.get(id);}
    for_each(f:(id:number,section:T)=>void){
        for(const id of this.order)f(id,this.data.get(id)!);
    }
    for_each_mut(f:(id:number,section:T)=>void){
        for(const id of this.order)f(id,this.data.get(id)!);
    }
}
