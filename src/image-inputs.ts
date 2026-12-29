import type {RecordIndex} from "./record-index";
import {definition} from "./expansion-bridge";
import {source,requireCode} from "./jit-lanes";
import {need} from "./traversal-model";

export function imageInputs(ctx:RecordIndex,cfg:ReadonlySet<string>){
    const s=ctx.scope;
    const u=definition(s,"UnwindContext","struct","rustc_codegen_cranelift::debuginfo::unwind");
    const o=definition(u,"WriteDebugInfo","trait","rustc_codegen_cranelift::debuginfo::object");
    const unw=ctx.load(u);
    need(ctx.load(o)?.includes("export const WriteDebugInfo:"),"missing object definitions");
    need(unw&&["export class UnwindContext{","static new(","add_function(","emit(","register_jit("].every(k=>unw.includes(k)),"unlinked unwind operations");
    ctx.link(u);ctx.link(o);
    const codegen="cranelift-codegen-0.138.0",obj="object-0.40.0",module="cranelift-module-0.138.0";
    function dep(path:string,kind:string,pkg:string){
        const parts=path.split("::"),d=s.find(parts);
        need(d&&d.kind===kind&&d.name===parts.at(-1)&&d.owner.registry===pkg,"image dependency "+path);
        return d.owner;
    }
    for(const id of ["Context","TargetFrontendConfig","Signature"])dep(id,"struct",codegen);
    dep("TargetIsa","trait",codegen);
    requireCode(source(dep("ControlPlane","struct","cranelift-control-0.138.0")),"pub struct ControlPlane{_private:(),}");
    requireCode(source(dep("cranelift_codegen::CompiledCode","struct",codegen)),"pub fn code_buffer(&self)->&[u8]");
    const owner=dep("Module","trait",module),m=source(owner);
    dep("DataDescription","struct",module);
    for(const k of ["FuncId","DataId","ModuleDeclarations","ModuleReloc","FuncOrDataId","Linkage","ModuleResult"]){
        need(dep(k,k==="ModuleResult"?"type":k==="Linkage"||k==="FuncOrDataId"?"enum":"struct",module).id===owner.id,"module owner "+k);
    }
    for(const code of [
        "pub type ModuleResult<T> =Result<T,ModuleError>;",
        "pub enum FuncOrDataId{Func(FuncId),Data(DataId),}",
        "pub struct ModuleReloc{pub offset:CodeOffset,pub kind:Reloc,pub name:ModuleRelocTarget,pub addend:i64,}",
        "fn declarations(&self)->&ModuleDeclarations;",
        "fn get_name(&self,name:&str)->Option<FuncOrDataId>",
        "fn declare_anonymous_function(&mut self,signature:&ir::Signature)->ModuleResult<FuncId>;",
        "fn define_function_with_control_plane(&mut self,func:FuncId,ctx:&mut Context,ctrl_plane:&mut ControlPlane,)->ModuleResult<()>;",
        "fn define_function_bytes(&mut self,func_id:FuncId,alignment:u64,bytes:&[u8],relocs:&[ModuleReloc],)->ModuleResult<()>;",
        "pub fn get_function_decl(&self,func_id:FuncId)->&FunctionDeclaration",
        "pub fn get_data_decl(&self,data_id:DataId)->&DataDeclaration",
        "pub fn linkage_name(&self,id:FuncId)->Cow<'_,str>",
        "pub fn linkage_name(&self,id:DataId)->Cow<'_,str>",
    ])requireCode(m,code);
    const product="cranelift-object-0.138.0";
    dep("ObjectProduct","struct",product);
    requireCode(source(dep("ObjectModule","struct",product)),"pub fn finish(mut self)->ObjectProduct");
    const jit=source(dep("cranelift_jit::JITModule","struct","cranelift-jit-0.138.0"));
    requireCode(jit,"pub fn finalize_definitions(&mut self)->ModuleResult<()>");
    requireCode(jit,"pub fn get_finalized_function(&self,func_id:FuncId)->*const u8");
    requireCode(jit,"pub fn get_finalized_data(&self,data_id:DataId)->(*const u8,usize)");
    requireCode(source(dep("GdbJitImageRegistration","struct","wasmtime-internal-jit-debug-51.0.0")),"pub fn register(file:Vec<u8>)->Self");
    const writer=source(dep("object::write::elf::SinglePhaseWriter","type",obj));
    for(const code of [
        "pub fn new_single_phase(endian:Endianness,is_64:bool,buffer:&'a mut dyn GrowableBuffer,)->Self",
        "pub fn write_file_header(&mut self,header:&FileHeader)->Result<()>",
        "pub fn write_program_headers_placeholder(&mut self,count:u32)->(u64,u64)",
        "pub fn write_null_symbol(&mut self)->u64",
        "pub fn add_string(&mut self,name:&'a [u8])->StringId",
        "pub fn string_offset(&self,id:Option<StringId>)->u32",
        "pub fn write_symbol(&mut self,sym:&Sym)->SymbolIndex",
        "pub fn write_strtab(&mut self)->Result<(u64,u32)>",
        "pub fn add_section_name(&mut self,name:&'a [u8])->StringId",
        "pub fn write_shstrtab(&mut self)->Result<(u64,u32)>",
        "pub fn write_null_section_header(&mut self)->u64",
        "pub fn section_name_offset(&self,id:Option<StringId>)->u32",
        "pub fn write_section_header(&mut self,section:&SectionHeader)->SectionIndex",
        "pub fn write_strtab_section_header(&mut self)",
        "pub fn write_symtab_section_header(&mut self,num_local:u32)",
        "pub fn write_shstrtab_section_header(&mut self)",
        "pub fn write_headers_to(&mut self,buffer:&mut dyn WritableBuffer,program_headers:&[ProgramHeader],)->Result<()>",
    ])requireCode(writer,code);
    const encoder=source(dep("object::write::elf::FileHeader","struct",obj));
    requireCode(encoder,"pub struct FileHeader{pub os_abi:elf::OsAbi,pub abi_version:u8,pub e_type:elf::FileType,pub e_machine:elf::Machine,pub e_entry:u64,pub e_flags:elf::FileFlags,}");
    requireCode(encoder,"pub struct Sym{pub section:Option<u32>,pub st_name:u32,pub st_info:elf::SymbolInfo,pub st_other:elf::SymbolOther,pub st_shndx:elf::SymbolSection,pub st_value:u64,pub st_size:u64,}");
    requireCode(encoder,"pub struct SectionHeader{pub sh_name:u32,pub sh_type:elf::SectionType,pub sh_flags:elf::SectionFlags,pub sh_addr:u64,pub sh_offset:u64,pub sh_size:u64,pub sh_link:u32,pub sh_info:u32,pub sh_addralign:u64,pub sh_entsize:u64,}");
    requireCode(source(dep("object::Endianness","enum",obj)),"pub enum Endianness{Little,Big,}");
    const elf=source(dep("object::elf::SymbolInfo","struct",obj));
    requireCode(elf,"SymbolInfo((st_bind.0 << 4)|(st_type.0 & 0xf))");
    for(const code of ["ELFOSABI_GNU=3","EM_X86_64=62","ET_EXEC=2","STB_LOCAL=0","STT_FUNC=2","STT_OBJECT=1",
        "SHT_NOBITS=8","SHF_ALLOC=1<<1","SHF_EXECINSTR=1<<2"]){
        dep("object::elf::"+code.split("=")[0],"const",obj);
        requireCode(elf,code+",");
    }
    const frame=ctx.relative(u),api=ctx.relative(u,"api"),object=ctx.relative(o,"api");
    ctx.provide(s,"api",`
import type {Module as Base,Context as Code,Runtime as Frames,Config,Isa,Linkage,Signature,DataDescription} from "${api}";
import type {Libunwind} from "${frame}";
import type {DataId,FuncId,ObjectProduct} from "${object}";
import type {Images,Option} from "@rc2ts/image";
import {add_u32} from "@rc2ts/image";
export type {Isa as TargetIsa,Config as TargetFrontendConfig,Signature,DataDescription,Linkage,DataId,FuncId,ObjectProduct};
export {type GdbJitImageRegistration,elf,FileFlags,SymbolOther,SymbolSection,type Vec,type str,type bool,type u64,type usize,type Option,Some,mem,ByteVec,copy_from_slice} from "@rc2ts/image";
export const checks:boolean=${cfg.has("debug_assertions")};
export function offset(a:number,b:number){return add_u32(a,b,checks);}
export interface Runtime extends Frames,Libunwind,Images{}
export interface ModuleResult<T>{unwrap():T;is_err():boolean}
export type FuncOrDataId={Func:FuncId}|{Data:DataId};
export interface ModuleDeclarations{
    get_function_decl(id:FuncId):{linkage_name(id:FuncId):string};
    get_data_decl(id:DataId):{linkage_name(id:DataId):string};
}
export class ControlPlane{#plane=0;}
export type ModuleReloc={offset:number;kind:number;name:object;addend:bigint};
type Compiled=ReturnType<ReturnType<Code["compiled_code"]>["unwrap"]>;
export interface Context extends Code{
    compiled_code():{unwrap():Compiled&{code_buffer():Uint8Array}};
}
export interface Module extends Base{
    declarations():ModuleDeclarations;
    get_name(name:string):Option<FuncOrDataId>;
    declare_function(name:string,linkage:Linkage,signature:Signature):ModuleResult<FuncId>;
    declare_anonymous_function(signature:Signature):ModuleResult<FuncId>;
    declare_data(name:string,linkage:Linkage,writable:boolean,tls:boolean):ModuleResult<DataId>;
    declare_anonymous_data(writable:boolean,tls:boolean):ModuleResult<DataId>;
    define_function_with_control_plane(func:FuncId,ctx:Context,ctrl_plane:ControlPlane):ModuleResult<void>;
    define_data(data_id:DataId,data:DataDescription):ModuleResult<void>;
}
export interface ObjectModule extends Module{finish():ObjectProduct}
export interface JITModule extends Module{
    finalize_definitions():ModuleResult<void>;
    get_address(name:{User:{namespace:number,index:number}}):bigint;
    get_finalized_function(id:FuncId):bigint;
    get_finalized_data(id:DataId):[bigint,bigint];
}
`);
    return {frame,api:ctx.relative(s,"api")};
}
