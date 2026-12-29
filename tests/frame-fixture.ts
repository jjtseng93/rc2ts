import {join} from "node:path";
import {appendFileSync} from "node:fs";
import {symbolDeps} from "./allocator-fixture";
import {relocationDeps} from "./relocation-fixture";

// Minimal declaration fixtures for lockfile-independent signature drift checks.
export async function frameDeps(dir:string,drift=false){
    const deps=[...await symbolDeps(dir),...await relocationDeps(dir)];
    for(const [name,version,source] of [
        ["target-lexicon","0.13.5","pub enum Architecture{X86_64,Aarch64(Aarch64Architecture),}pub enum OperatingSystem{MacOSX(Option<DeploymentTarget>),}"],
        ["cranelift-jit","0.138.0","pub struct JITModule;impl JITModule{pub fn get_address(&self,name:&ModuleRelocTarget)->*const u8{}}"],
        ["cranelift-codegen","0.138.0",`pub mod ir;pub mod isa;
            pub enum MachExceptionHandler{Tag(ExceptionTag,LabelOrOffset),Default(LabelOrOffset),Context(ExceptionContextLoc),}
            pub struct MachCallSiteItem<'a>{pub ret_addr:CodeOffset,pub exception_handlers:&'a [MachExceptionHandler],}
            pub struct Context;
            pub struct CompiledCode;impl CompiledCode{pub fn create_unwind_info(&self,isa:&dyn crate::isa::TargetIsa,)->CodegenResult<Option<crate::isa::unwind::UnwindInfo>>{}}
            impl Context{pub fn compiled_code(&self)->Option<&CompiledCode>{}}
            impl Buffer{pub fn call_sites(&self)->impl Iterator<Item=MachCallSiteItem<'_>>+'_{}}
            impl LabelOrOffset{pub fn as_offset(&self)->CodeOffset{}}`],
    ]){
        const folder=join(dir,name);
        deps.push(folder);
        await Bun.write(join(folder,"Cargo.toml"),'[package]\nname="'+name+'"\nversion="'+version+'"\nedition="2021"\n');
        await Bun.write(join(folder,"src/lib.rs"),source);
    }
    const codegen=join(dir,"cranelift-codegen/src");
    await Bun.write(join(codegen,"ir.rs"),`
        pub enum Endianness{Little,Big,}
        pub struct Signature{pub params:Vec<AbiParam>,pub returns:Vec<AbiParam>,pub call_conv:CallConv,}
        pub struct AbiParam;
        impl AbiParam{pub fn new(vt:Type)->Self{}}`);
    await Bun.write(join(codegen,"isa/mod.rs"),`
        pub mod unwind;
        pub enum CallConv{Fast,Tail,SystemV,WindowsFastcall,AppleAarch64,Probestack,Winch,PreserveAll,}
        pub struct TargetFrontendConfig{pub default_call_conv:CallConv,}
        impl TargetFrontendConfig{pub fn pointer_type(self)->ir::Type{}pub fn pointer_bytes(self)->u8{}}
        pub trait TargetIsa{fn triple(&self)->&Triple;fn create_systemv_cie(&self)->Option<gimli::write::CommonInformationEntry>{}}
        impl dyn TargetIsa{pub fn endianness(&self)->ir::Endianness{}pub fn frontend_config(&self)->TargetFrontendConfig{}}`);
    await Bun.write(join(codegen,"isa/unwind/mod.rs"),`
        pub mod systemv;
        pub type CfaUnwindInfo=systemv::UnwindInfo;
        pub enum UnwindInfo{WindowsX64(winx64::UnwindInfo),WindowsArm64(winarm64::UnwindInfo),SystemV(CfaUnwindInfo),}`);
    await Bun.write(join(codegen,"isa/unwind/systemv.rs"),`
        pub struct UnwindInfo;
        impl UnwindInfo{pub fn to_fde(&self,address:Address)->gimli::write::FrameDescriptionEntry{}}`);
    appendFileSync(join(dir,"cranelift-module/src/lib.rs"),`
        pub enum Linkage{Import,Local,Preemptible,Hidden,Export,}
        pub trait Module{
            fn isa(&self)->&dyn isa::TargetIsa;
            fn target_config(&self)->isa::TargetFrontendConfig{}
            fn declare_function(&mut self,name:&str,linkage:Linkage,signature:&ir::Signature,)->ModuleResult<FuncId>;
            fn declare_data(&mut self,name:&str,linkage:Linkage,writable:bool,tls:bool,)->ModuleResult<DataId>;
            fn declare_anonymous_data(&mut self,writable:bool,tls:bool)->ModuleResult<DataId>;
            fn declare_func_in_data(&self,func_id:FuncId,data:&mut DataDescription)->ir::FuncRef{}
            fn declare_data_in_data(&self,data_id:DataId,data:&mut DataDescription)->ir::GlobalValue{}
            fn define_data(&mut self,data_id:DataId,data:&DataDescription)->ModuleResult<()>;
        }
        pub struct DataDescription;
        impl DataDescription{
            pub fn new()->Self{}
            pub fn define(&mut self,contents:Box<[u8]>){}
            pub fn set_custom_section(&mut self,section:&str){}
            pub fn write_function_addr(&mut self,offset:CodeOffset,func:ir::FuncRef){}
            pub fn write_data_addr(&mut self,offset:CodeOffset,data:ir::GlobalValue,addend:Addend){}
        }`);
    appendFileSync(join(dir,"gimli/src/lib.rs"),`
        pub mod write;
        pub struct DwEhPe(pub u8);
        constants!{DW_EH_PE_absptr=0x0,DW_EH_PE_indirect=0x80,DW_EH_PE_pcrel=0x10,DW_EH_PE_sdata4=0x0b,DW_EH_PE_sdata8=0x0c,DW_EH_PE_udata4=0x3,}`);
    await Bun.write(join(dir,"gimli/src/write.rs"),`
        define_id!(CieId,FrameTable);
        pub struct FrameTable;
        impl FrameTable{
            pub fn add_cie(&mut self,cie:CommonInformationEntry)->CieId{}
            pub fn add_fde(&mut self,cie:CieId,fde:FrameDescriptionEntry){}
            pub fn write_eh_frame<W:Writer>(&self,w:&mut EhFrame<W>)->Result<${drift?"u32":"()"}>{}
        }
        pub struct CommonInformationEntry{pub personality:Option<(constants::DwEhPe,Address)>,pub lsda_encoding:Option<constants::DwEhPe>,pub fde_address_encoding:constants::DwEhPe,}
        pub struct FrameDescriptionEntry{pub lsda:Option<Address>,}
        pub trait Section<W:Writer>:DerefMut<Target=W>{fn id(&self)->SectionId;}
        pub struct Sections<W>{pub eh_frame:EhFrame<W>,}`);
    return deps;
}
