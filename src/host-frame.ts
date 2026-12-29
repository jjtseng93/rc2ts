// Inputs from gimli 0.33, Cranelift 0.138 and target-lexicon 0.13.
// These string tags are the variant names used at a provider boundary,
// not numeric discriminants of non-exhaustive Rust enums.
import {gimli as base,writerPanic} from "./host-gimli";
export {Format,Writer,u64,None,type Encoding,type Address,type Option} from "./host-gimli";
export {type RunTimeEndian,type cranelift_jit} from "./host-dwarf";
export type bool=boolean;
export type str=string;
export function Some<T>(value:T){return value;}
export function unreachable():never{throw Error("entered unreachable code");}
export function unimplemented(value:{kind:string}):never{throw Error("not implemented: "+value.kind);}
export function unwrap(f:()=>void){
    try{f();}catch(err){writerPanic(err);}
}
export namespace gimli{
    export import DwEhPe=base.DwEhPe;
    export const DW_EH_PE_absptr=new DwEhPe(0);
    export const DW_EH_PE_indirect=new DwEhPe(0x80);
    export const DW_EH_PE_pcrel=new DwEhPe(0x10);
    export const DW_EH_PE_sdata4=new DwEhPe(0x0b);
    export const DW_EH_PE_sdata8=new DwEhPe(0x0c);
    export const DW_EH_PE_udata4=new DwEhPe(0x03);
}
export namespace target_lexicon{
    export const Architecture={X86_64:"X86_64",Aarch64:"Aarch64"} as const;
    export const OperatingSystem={MacOSX:"MacOSX"} as const;
}
export const UnwindInfo={SystemV:"SystemV",WindowsX64:"WindowsX64",WindowsArm64:"WindowsArm64"} as const;
export const MachExceptionHandler={Tag:"Tag",Default:"Default",Context:"Context"} as const;

export function subtract_one(ret_addr:number,checked:boolean){
    if(ret_addr!==(ret_addr>>>0)||(checked&&ret_addr===0))throw RangeError("return offset overflow");
    return BigInt((ret_addr-1)>>>0);
}

// The imported extern consumes a pointer to a zero-terminated byte buffer.
// Keep the exact view reachable until process exit, including on a failed
// callback. No address is invented here or dereferenced from JS.
const frames=new Set<Uint8Array>();
export function retained(bytes:Uint8Array){return frames.has(bytes);}
export class ManuallyDrop{
    private constructor(private readonly bytes:Uint8Array){frames.add(bytes);}
    static new(data:Uint8Array,suffix:number[]){
        const bytes=new Uint8Array(data.length+suffix.length);
        bytes.set(data);
        bytes.set(suffix,data.length);
        return new ManuallyDrop(bytes);
    }
    as_ptr(){return this.bytes;}
}
