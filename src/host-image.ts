import {ByteVec} from "./host-byte-vec";
export {ByteVec};
// ABI used by object::write::elf and the JIT image registrar. The external
// implementation owns ELF serialization and registration, including errors.
export type bool=boolean;
export type usize=number;
export type u64=bigint;
export type str=string;
export type Vec<T>=T[];
export type Option<T>=T|null;
export function Some<T>(v:T){return v;}
export type Result<T>={unwrap():T};
export namespace elf{
    export const Endianness={Little:0,Big:1} as const;
    export type Endianness=typeof Endianness[keyof typeof Endianness];
    export const ELFOSABI_GNU=3,EM_X86_64=62,ET_EXEC=2;
    export const STB_LOCAL=0,STT_FUNC=2,STT_OBJECT=1;
    export type SymbolType=typeof STT_FUNC|typeof STT_OBJECT;
    export const SHT_NOBITS=8,SHF_ALLOC=1<<1,SHF_EXECINSTR=1<<2;
    export class SectionIndex{constructor(readonly _0:number){}}
    export const SymbolInfo={new(bind:number,ty:SymbolType){return (bind<<4)|(ty&15);}};
}
function zero(){return 0;}
export const FileFlags={default:zero};
export const SymbolOther={default:zero};
export const SymbolSection={default:zero};
type FileHeader={
    os_abi:number;abi_version:number;e_type:number;e_machine:number;e_entry:u64;e_flags:number;
};
export type Sym={
    section:Option<number>;st_name:number;st_info:number;st_other:number;st_shndx:number;
    st_value:u64;st_size:u64;
};
export type SectionHeader={
    sh_name:number;sh_type:number;sh_flags:number;sh_addr:u64;sh_offset:u64;sh_size:u64;
    sh_link:number;sh_info:number;sh_addralign:u64;sh_entsize:u64;
};
export interface ImageWriter{
    write_file_header(header:FileHeader):Result<void>;
    write_program_headers_placeholder(count:number):[u64,u64];
    write_null_symbol():u64;
    add_string(bytes:Uint8Array):number;
    string_offset(id:Option<number>):number;
    write_symbol(sym:Sym):number;
    write_strtab():Result<[u64,number]>;
    add_section_name(name:Uint8Array):number;
    write_shstrtab():Result<[u64,number]>;
    write_null_section_header():u64;
    section_name_offset(id:Option<number>):number;
    write_section_header(section:SectionHeader):elf.SectionIndex;
    write_strtab_section_header():void;
    write_symtab_section_header(count:number):void;
    write_shstrtab_section_header():void;
    write_headers_to(buf:ByteVec,program:never[]):Result<void>;
}
export type GdbJitImageRegistration=object;
export interface Images{
    SinglePhaseWriter:{
        new_single_phase(endian:elf.Endianness,is64:boolean,buf:ByteVec):ImageWriter;
    };
    GdbJitImageRegistration:{register(bytes:ByteVec):GdbJitImageRegistration};
}
// mem::forget keeps the registration alive. It must not be released when
// the wrapper returns the underlying module.
const registrations=new Set<GdbJitImageRegistration>();
export function registered(value:GdbJitImageRegistration){return registrations.has(value);}
export const mem={forget(value:GdbJitImageRegistration){registrations.add(value);}};
export function add_u32(a:number,b:number,checked:boolean){
    if(a!==(a>>>0)||b!==(b>>>0)||checked&&a+b>0xffffffff)throw RangeError("section index overflow");
    return (a+b)>>>0;
}
export function copy_from_slice(bytes:ByteVec,src:ByteVec){
    const dst=bytes.bytes(),header=src.bytes();
    if(header.end>dst.end)throw RangeError("header region outside image");
    dst.data.set(header.data.subarray(0,header.end));
}
