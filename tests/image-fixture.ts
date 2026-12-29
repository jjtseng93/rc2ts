import {join} from "node:path";
import {appendFileSync} from "node:fs";
import {frameDeps} from "./frame-fixture";

// Only external declaration shapes needed in addition to frameDeps.
export async function imageDeps(dir:string,changed=false){
    const deps=await frameDeps(dir);
    for(const [name,version,api] of [
        ["wasmtime-internal-jit-debug","51.0.0","pub mod gdb_jit_int;"],
        ["cranelift-control","0.138.0","pub struct ControlPlane{_private:(),}"],
    ]){
        const folder=join(dir,name);deps.push(folder);
        await Bun.write(join(folder,"Cargo.toml"),'[package]\nname="'+name+'"\nversion="'+version+'"\nedition="2021"\n');
        await Bun.write(join(folder,"src/lib.rs"),api);
    }
    await Bun.write(join(dir,"wasmtime-internal-jit-debug/src/gdb_jit_int.rs"),`
        pub struct GdbJitImageRegistration;
        impl GdbJitImageRegistration{pub fn register(file:Vec<u8>)->Self{}}`);
    appendFileSync(join(dir,"cranelift-codegen/Cargo.toml"),'\n[dependencies]\ncranelift-control="0.138.0"\n');
    const append=(name:string,code:string)=>appendFileSync(join(dir,name,"src/lib.rs"),code);
    append("cranelift-codegen",`
        pub use cranelift_control as control;
        impl CompiledCode{pub fn code_buffer(&self)->&[u8]{}}`);
    append("cranelift-object",`
        pub struct ObjectModule;
        impl ObjectModule{pub fn finish(mut self)->ObjectProduct{}}`);
    append("cranelift-jit",`impl JITModule{
        pub fn finalize_definitions(&mut self)->ModuleResult<()>{}
        pub fn get_finalized_function(&self,func_id:FuncId)->*const u8{}
        pub fn get_finalized_data(&self,data_id:DataId)->(*const u8,usize){}
    }`);
    append("cranelift-module",`
        pub type ModuleResult<T> = Result<T,ModuleError>;
        pub enum FuncOrDataId{Func(FuncId),Data(DataId),}
        pub struct ModuleReloc{pub offset:CodeOffset,pub kind:Reloc,pub name:ModuleRelocTarget,pub addend:i64,}
        pub struct ModuleDeclarations;
        trait Definitions{
            fn declarations(&self)->&ModuleDeclarations;
            fn get_name(&self,name:&str)->Option<FuncOrDataId>{}
            fn declare_anonymous_function(&mut self,signature:&ir::Signature)->ModuleResult<FuncId>;
            fn define_function_with_control_plane(&mut self,func:FuncId,ctx:&mut Context,ctrl_plane:&mut ControlPlane,)->ModuleResult<()>;
            fn define_function_bytes(&mut self,func_id:FuncId,alignment:u64,bytes:&[u8],relocs:&[ModuleReloc],)->ModuleResult<()>;
        }
        impl ModuleDeclarations{
            pub fn get_function_decl(&self,func_id:FuncId)->&FunctionDeclaration{}
            pub fn get_data_decl(&self,data_id:DataId)->&DataDeclaration{}
        }
        impl FunctionDeclaration{pub fn linkage_name(&self,id:FuncId)->Cow<'_,str>{}}
        impl DataDeclaration{pub fn linkage_name(&self,id:DataId)->Cow<'_,str>{}}`);
    append("object","pub mod elf;pub enum Endianness{Little,Big,}");
    const object=join(dir,"object/src");
    appendFileSync(join(object,"write.rs"),"pub mod elf;");
    const fields=["ELFOSABI_GNU=3","EM_X86_64=62","ET_EXEC=2","STB_LOCAL=0","STT_FUNC=2","STT_OBJECT=1","SHT_NOBITS=8","SHF_ALLOC=1<<1","SHF_EXECINSTR=1<<2"];
    await Bun.write(join(object,"elf.rs"),`
        pub struct SymbolInfo(u8);
        impl SymbolInfo{pub fn new(st_bind:SymbolBind,st_type:SymbolType)->Self{SymbolInfo((st_bind.0<<4)|(st_type.0&0xf))}}
        constants!{${fields.join(",")},}
        ${fields.map(f=>"pub const "+f.replace("=",":u32=")+";").join("\n")}`);
    await Bun.write(join(object,"write/elf.rs"),`
        pub struct FileHeader{pub os_abi:elf::OsAbi,pub abi_version:u8,pub e_type:elf::FileType,pub e_machine:elf::Machine,pub e_entry:u64,pub e_flags:elf::FileFlags,}
        pub struct Sym{pub section:Option<u32>,pub st_name:u32,pub st_info:elf::SymbolInfo,pub st_other:elf::SymbolOther,pub st_shndx:elf::SymbolSection,pub st_value:u64,pub st_size:u64,}
        pub struct SectionHeader{pub sh_name:u32,pub sh_type:elf::SectionType,pub sh_flags:elf::SectionFlags,pub sh_addr:u64,pub sh_offset:u64,pub sh_size:u64,pub sh_link:u32,pub sh_info:u32,pub sh_addralign:u64,pub sh_entsize:u64,}
        pub type SinglePhaseWriter<'a> = Writer<'a,SinglePhase>;
        impl<'a> Writer<'a,SinglePhase>{
            pub fn new_single_phase(endian:Endianness,is_64:bool,buffer:&'a mut dyn GrowableBuffer,)->Self{}
            pub fn write_file_header(&mut self,header:&FileHeader)->Result<()>{}
            pub fn write_program_headers_placeholder(&mut self,count:u32)->(u64,u64){}
            pub fn write_null_symbol(&mut self)->u64{}
            pub fn add_string(&mut self,name:&'a [u8])->StringId{}
            pub fn string_offset(&self,id:Option<StringId>)->u32{}
            pub fn write_symbol(&mut self,sym:&Sym)->SymbolIndex{}
            pub fn write_strtab(&mut self)->Result<(u64,u32)>{}
            pub fn add_section_name(&mut self,name:&'a [u8])->StringId{}
            pub fn write_shstrtab(&mut self)->Result<(u64,u32)>{}
            pub fn write_null_section_header(&mut self)->u64{}
            pub fn section_name_offset(&self,id:Option<StringId>)->u32{}
            pub fn write_section_header(&mut self,section:&SectionHeader)->SectionIndex{}
            pub fn write_strtab_section_header(&mut self){}
            pub fn write_symtab_section_header(&mut self,num_local:${changed?"u8":"u32"}){}
            pub fn write_shstrtab_section_header(&mut self){}
            pub fn write_headers_to(&mut self,buffer:&mut dyn WritableBuffer,program_headers:&[ProgramHeader],)->Result<()>{}
        }`);
    return deps;
}
