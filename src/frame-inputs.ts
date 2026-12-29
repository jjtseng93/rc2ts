import type {RecordIndex} from "./record-index";
import {definition} from "./expansion-bridge";
import {source,requireCode} from "./jit-lanes";
import {need} from "./traversal-model";
import {tags} from "./cranelift-factories";

export function frameInputs(ctx:RecordIndex,cfg:ReadonlySet<string>){
    const s=ctx.scope,base="rustc_codegen_cranelift::debuginfo::";
    const object=definition(s,"WriteDebugInfo","trait",base+"object");
    const addresses=definition(s,"address_for_func","fn",base+"emit");
    const tables=definition(s,"GccExceptTable","struct",base+"gcc_except_table");
    const oa=ctx.load(object),ea=ctx.load(addresses),ta=ctx.load(tables);
    need(ea&&ta&&oa?.includes("export const WriteDebugInfo:")&&ea?.includes("export class WriterRelocate ")&&
        ta?.includes("export class GccExceptTable"),"linked object, address and LSDA writers");
    for(const [name,kind] of [["address_for_data","fn"],["DebugRelocName","enum"]]){
        definition(s,name,kind,addresses.id);
        need(ea.includes("export ")&&ea.includes(name),"missing address export "+name);
    }
    for(const name of ["Action","ActionKind","ActionTable","CallSite","CallSiteTable","TypeInfoTable"]){
        definition(s,name,name==="ActionKind"?"enum":"struct",tables.id);
        need(ta.includes("export class "+name)||ta.includes("export const "+name),"missing table export "+name);
    }
    ctx.link(object);ctx.link(addresses);ctx.link(tables);
    const codegen="cranelift-codegen-0.138.0",module="cranelift-module-0.138.0",dwarf="gimli-0.33.0";
    function dep(path:string,kind:string,pkg=codegen){
        const parts=path.split("::"),d=s.find(parts);
        need(d&&d.name===parts.at(-1)&&d.kind===kind&&d.owner.registry===pkg,"frame dependency "+path);
        return d.owner;
    }
    dep("FxHashMap","type","rustc-hash-2.1.4");
    dep("ObjectProduct","struct","cranelift-object-0.138.0");
    dep("object::BinaryFormat","enum","object-0.40.0");
    requireCode(source(dep("cranelift_jit::JITModule","struct","cranelift-jit-0.138.0")),"pub fn get_address(&self,name:&ModuleRelocTarget)->*const u8");
    requireCode(source(dep("cranelift_codegen::CompiledCode","struct")),
        "pub fn create_unwind_info(&self,isa:&dyn crate::isa::TargetIsa,)->CodegenResult<Option<crate::isa::unwind::UnwindInfo>>");
    const owner=dep("Module","trait",module),m=source(owner);
    for(const k of ["DataId","FuncId","Linkage"]){
        need(dep(k,k==="Linkage"?"enum":"struct",module).id===owner.id,"module owner "+k);
    }
    for(const code of [
        "fn isa(&self)->&dyn isa::TargetIsa;","fn target_config(&self)->isa::TargetFrontendConfig",
        "fn declare_function(&mut self,name:&str,linkage:Linkage,signature:&ir::Signature,)->ModuleResult<FuncId>;",
        "fn declare_data(&mut self,name:&str,linkage:Linkage,writable:bool,tls:bool,)->ModuleResult<DataId>;",
        "fn declare_anonymous_data(&mut self,writable:bool,tls:bool)->ModuleResult<DataId>;",
        "fn declare_func_in_data(&self,func_id:FuncId,data:&mut DataDescription)->ir::FuncRef",
        "fn declare_data_in_data(&self,data_id:DataId,data:&mut DataDescription)->ir::GlobalValue",
        "fn define_data(&mut self,data_id:DataId,data:&DataDescription)->ModuleResult<()>;",
    ])requireCode(m,code);
    const d=source(dep("DataDescription","struct",module));
    for(const code of ["pub fn new()->Self","pub fn define(&mut self,contents:Box<[u8]>)",
        "pub fn set_custom_section(&mut self,section:&str)",
        "pub fn write_function_addr(&mut self,offset:CodeOffset,func:ir::FuncRef)",
        "pub fn write_data_addr(&mut self,offset:CodeOffset,data:ir::GlobalValue,addend:Addend)",
    ])requireCode(d,code);
    const sig=source(dep("Signature","struct"));
    requireCode(sig,"pub struct Signature{pub params:Vec<AbiParam>,pub returns:Vec<AbiParam>,pub call_conv:CallConv,}");
    requireCode(source(dep("AbiParam","struct")),"pub fn new(vt:Type)->Self");
    const context=source(dep("Context","struct"));
    requireCode(context,"pub fn compiled_code(&self)->Option<&CompiledCode>");
    const isa=source(dep("cranelift_codegen::isa::TargetIsa","trait"));
    for(const code of ["pub fn endianness(&self)->ir::Endianness","fn triple(&self)->&Triple;",
        "fn create_systemv_cie(&self)->Option<gimli::write::CommonInformationEntry>",
        "pub fn frontend_config(&self)->TargetFrontendConfig","pub fn pointer_type(self)->ir::Type",
        "pub fn pointer_bytes(self)->u8","pub default_call_conv:CallConv,"])requireCode(isa,code);
    const lex="target-lexicon-0.13.5";
    const arch=source(dep("target_lexicon::Architecture","enum",lex));
    requireCode(arch,"X86_64,");
    requireCode(arch,"Aarch64(Aarch64Architecture),");
    requireCode(source(dep("target_lexicon::OperatingSystem","enum",lex)),"MacOSX(Option<DeploymentTarget>),");
    const buffer=source(dep("MachExceptionHandler","enum"));
    requireCode(buffer,"pub enum MachExceptionHandler{Tag(ExceptionTag,LabelOrOffset),Default(LabelOrOffset),Context(ExceptionContextLoc),}");
    requireCode(buffer,"pub fn call_sites(&self)->impl Iterator<Item=MachCallSiteItem<'_>>+'_");
    requireCode(buffer,"pub ret_addr:CodeOffset,");
    requireCode(buffer,"pub exception_handlers:&'a [MachExceptionHandler],");
    requireCode(buffer,"pub fn as_offset(&self)->CodeOffset");
    const unw=source(dep("UnwindInfo","enum"));
    for(const code of ["pub type CfaUnwindInfo=systemv::UnwindInfo;","WindowsX64(winx64::UnwindInfo),",
        "WindowsArm64(winarm64::UnwindInfo),","SystemV(CfaUnwindInfo),"])requireCode(unw,code);
    requireCode(source(dep("cranelift_codegen::isa::unwind::systemv::UnwindInfo","struct")),
        "pub fn to_fde(&self,address:Address)->gimli::write::FrameDescriptionEntry");
    const frame=source(dep("FrameTable","struct",dwarf));
    for(const code of ["define_id!(CieId,","pub fn add_cie(&mut self,cie:CommonInformationEntry)->CieId",
        "pub fn add_fde(&mut self,cie:CieId,fde:FrameDescriptionEntry)",
        "pub fn write_eh_frame<W:Writer>(&self,w:&mut EhFrame<W>)->Result<()>",
        "pub personality:Option<(constants::DwEhPe,Address)>,","pub lsda_encoding:Option<constants::DwEhPe>,",
        "pub fde_address_encoding:constants::DwEhPe,","pub lsda:Option<Address>,"])requireCode(frame,code);
    const section=source(dep("Section","trait",dwarf));
    requireCode(section,"pub trait Section<W:Writer>:DerefMut<Target=W>{fn id(&self)->SectionId;");
    requireCode(section,"pub eh_frame:EhFrame<W>,");
    const pe=source(dep("gimli::DwEhPe","struct",dwarf));
    for(const code of ["absptr=0x0","indirect=0x80","pcrel=0x10","sdata4=0x0b","sdata8=0x0c","udata4=0x3"]){
        requireCode(pe,"DW_EH_PE_"+code+",");
    }
    const endian=tags(dep("Endianness","enum"),"Endianness",["Little","Big"]);
    const linkage=tags(owner,"Linkage",["Import","Local"]);
    const calls=tags(dep("cranelift_codegen::isa::CallConv","enum"),"CallConv",[]);
    ctx.provide(s,"api",`${endian}
${linkage}
${calls}
export const unwinding:boolean=${cfg.has("feature=unwinding")};
import {FuncId,DataId,SectionId} from "${ctx.relative(object,"api")}";
import {WriterRelocate} from "${ctx.relative(addresses)}";
import {type Address,type Option,subtract_one,gimli,UnwindInfo,MachExceptionHandler} from "@rc2ts/frame";
export {MachExceptionHandler,UnwindInfo,target_lexicon,type Option,Some,None,type bool,type str,ManuallyDrop,unreachable,unimplemented,unwrap} from "@rc2ts/frame";
export function ret_start(n:number){return subtract_one(n,${cfg.has("debug_assertions")});}

export type CieId=number;
export type CommonInformationEntry={
    fde_address_encoding:gimli.DwEhPe;
    lsda_encoding:Option<gimli.DwEhPe>;
    personality:Option<[gimli.DwEhPe,Address]>;
};
export interface FrameDescriptionEntry{lsda:Option<Address>}
type Result<T>={unwrap():T};
export class EhFrame{
    private constructor(readonly _0:WriterRelocate){}
    static from(writer:WriterRelocate){return new EhFrame(writer);}
    id(){return SectionId.EhFrame;}
}
export interface FrameTable{
    add_cie(cie:CommonInformationEntry):CieId;
    add_fde(cie:CieId,fde:FrameDescriptionEntry):void;
    write_eh_frame(eh:EhFrame):Result<void>;
}
export interface DataDescription{
    define(bytes:Uint8Array):void;
    write_function_addr(offset:number,func:number):void;
    write_data_addr(offset:number,data:number,addend:bigint):void;
    set_custom_section(section:string):void;
}
export interface AbiParam{readonly value_type:number}
export interface Signature{params:AbiParam[];returns:AbiParam[];call_conv:CallConv}
export interface Runtime{
    FrameTable:{default():FrameTable};
    DataDescription:{new:()=>DataDescription};
    AbiParam:{new:(ty:number)=>AbiParam};
    types:{I32:number;I64:number};
}
export interface Config{
    pointer_type():number;
    pointer_bytes():number;
    default_call_conv:CallConv;
}
export interface Isa{
    endianness():Endianness;
    create_systemv_cie():Option<CommonInformationEntry>;
    triple():{architecture:string;operating_system:string};
    frontend_config():Config;
}
export interface Module{
    isa():Isa;
    target_config():Config;
    declare_function(name:string,linkage:Linkage,sig:Signature):Result<FuncId>;
    declare_data(name:string,linkage:Linkage,writable:boolean,tls:boolean):Result<DataId>;
    declare_anonymous_data(writable:boolean,tls:boolean):Result<DataId>;
    declare_func_in_data(id:FuncId,data:DataDescription):number;
    declare_data_in_data(id:DataId,data:DataDescription):number;
    define_data(id:DataId,data:DataDescription):Result<void>;
}
type Info={kind:typeof UnwindInfo.SystemV;value:{to_fde(address:Address):FrameDescriptionEntry}}|
    {kind:typeof UnwindInfo.WindowsX64|typeof UnwindInfo.WindowsArm64;value:unknown};
type Handler={kind:typeof MachExceptionHandler.Tag;tag:{as_u32():number};landingpad:{as_offset():number}}|
    {kind:typeof MachExceptionHandler.Default|typeof MachExceptionHandler.Context;value:unknown};
export type CallSite={ret_addr:number;exception_handlers:readonly Handler[]};
export interface Context{
    compiled_code():Result<{
        create_unwind_info(isa:Isa):Result<Option<Info>>;
        buffer:{call_sites():readonly CallSite[]};
    }>;
}
`);
    return {api:ctx.relative(s,"api"),object,emit:ctx.relative(addresses),tables:ctx.relative(tables)};
}
