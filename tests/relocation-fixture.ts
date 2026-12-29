// External declaration fixtures for the four locked object-writer packages.
// These inputs are for import resolution and drift detection only.
import {join} from "node:path";

export async function relocationDeps(dir:string,drift=false){
    async function dep(name:string,version:string,source:string){
        const path=join(dir,name);
        await Bun.write(join(path,"Cargo.toml"),'[package]\nname="'+name+'"\nversion="'+version+'"\nedition="2021"');
        await Bun.write(join(path,"src/lib.rs"),source);
        return path;
    }
    const clif=await dep("cranelift-object","0.138.0",`pub struct ObjectProduct{pub object:Object<'static>,}
        impl ObjectProduct{
            pub fn function_symbol(&self,id:FuncId)->SymbolId{unimplemented!()}
            pub fn data_symbol(&self,id:DataId)->SymbolId{unimplemented!()}
        }`);
    const module=await dep("cranelift-module","0.138.0",`pub struct FuncId(u32);entity_impl!(FuncId,"funcid");
        pub struct DataId(u32);entity_impl!(DataId,"dataid");
        impl From<DataId> for ModuleRelocTarget {fn from(id:DataId)->Self{Self::User{namespace:1,index:id.0,}}}
        impl From<FuncId> for ModuleRelocTarget {fn from(id:FuncId)->Self{Self::User{namespace:0,index:id.0,}}}`);
    const gimli=await dep("gimli","0.33.0",`pub enum SectionId { DebugAbbrev, DebugAddr, DebugAranges, DebugCuIndex, DebugFrame, EhFrame, EhFrameHdr, DebugInfo, DebugLine, DebugLineStr, DebugLoc, DebugLocLists, DebugMacinfo, DebugMacro, DebugNames, DebugPubNames, DebugPubTypes, DebugRanges, DebugRngLists, DebugStr, DebugStrOffsets, DebugTuIndex, DebugTypes, }
        impl SectionId{pub fn name(self)->&'static str{match self{
            SectionId::DebugAbbrev => ".debug_abbrev",
            SectionId::DebugAddr => ".debug_addr",
            SectionId::DebugAranges => ".debug_aranges",
            SectionId::DebugCuIndex => ".debug_cu_index",
            SectionId::DebugFrame => ".debug_frame",
            SectionId::EhFrame => ".eh_frame",
            SectionId::EhFrameHdr => ".eh_frame_hdr",
            SectionId::DebugInfo => ".debug_info",
            SectionId::DebugLine => ".debug_line",
            SectionId::DebugLineStr => ".debug_line_str",
            SectionId::DebugLoc => ".debug_loc",
            SectionId::DebugLocLists => ".debug_loclists",
            SectionId::DebugMacinfo => ".debug_macinfo",
            SectionId::DebugMacro => ".debug_macro",
            SectionId::DebugNames => ".debug_names",
            SectionId::DebugPubNames => ".debug_pubnames",
            SectionId::DebugPubTypes => ".debug_pubtypes",
            SectionId::DebugRanges => ".debug_ranges",
            SectionId::DebugRngLists => ".debug_rnglists",
            SectionId::DebugStr => ".debug_str",
            SectionId::DebugStrOffsets => ".debug_str_offsets",
            SectionId::DebugTuIndex => ".debug_tu_index",
            SectionId::DebugTypes => ".debug_types",
        }}}`);
    const object=await dep("object","0.40.0",`pub mod write;
        pub enum BinaryFormat { Coff, Elf, MachO, Pe, Wasm, Xcoff, }
        pub enum SectionKind { Unknown, Text, Data, ReadOnlyData, ReadOnlyDataWithRel, ReadOnlyString, UninitializedData, Tls, UninitializedTls, TlsVariables, OtherString, Other, Debug, DebugString, Linker, Note, Metadata, }
        pub enum RelocationKind { Unknown, None, Absolute, Relative, Got, GotRelative, GotBaseRelative, GotBaseOffset, PltRelative, ImageOffset, SectionOffset, SectionIndex, }
        pub enum RelocationEncoding { Unknown, Generic, X86Signed, X86RipRelative, X86RipRelativeMovq, X86Branch, S390xDbl, AArch64Call, LoongArchBranch, SharcTypeA, SharcTypeB, E2KLit, E2KDisp, }
        pub enum RelocationFlags{Generic{kind:RelocationKind,encoding:RelocationEncoding,size:u8,},}`);
    await Bun.write(join(object,"src/write.rs"),`
        pub enum StandardSegment { Text, Data, Debug, }
        pub enum StandardSection { Text, Data, ReadOnlyData, ReadOnlyDataWithRel, ReadOnlyString, UninitializedData, Tls, UninitializedTls, TlsVariables, GnuProperty, EhFrame, }
        pub struct SectionId(usize);
        pub struct SymbolId(usize);
        pub struct Relocation{pub offset:u64,pub symbol:SymbolId,pub addend:i64,pub flags:RelocationFlags,}
        impl<'a> Object<'a>{
            pub fn format(&self)->BinaryFormat{unimplemented!()}
            pub fn segment_name(&self,segment:StandardSegment)->&'static [u8]{unimplemented!()}
            pub fn section_mut(&mut self,section:SectionId)->&mut Section<'a>{unimplemented!()}
            pub fn section_id(&mut self,section:StandardSection)->SectionId{unimplemented!()}
            pub fn add_section(&mut self,segment:Vec<u8>,name:Vec<u8>,kind:SectionKind)->SectionId{unimplemented!()}
            pub fn section_symbol(&mut self,section_id:SectionId)->SymbolId{unimplemented!()}
            pub fn symbol_section_and_offset(&mut self,symbol_id:SymbolId)->Option<(SymbolId,u64)>{unimplemented!()}
            pub fn add_relocation(&mut self,section:SectionId,relocation:Relocation)->Result<()>{unimplemented!()}
        }
        impl<'a> Section<'a>{
            pub fn set_data<T>(&mut self,data:T,align:${drift?"u32":"u64"})where T:Into<Cow<'a,[u8]>>,{unimplemented!()}
        }`);
    return [clif,module,gimli,object];
}
