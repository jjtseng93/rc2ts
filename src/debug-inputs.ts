import type {RecordIndex,RecordScope} from "./record-index";
import {definition} from "./expansion-bridge";
import {signature} from "./lint-handler";
import {source,requireCode} from "./jit-lanes";
import {need} from "./traversal-model";

export function debugInputs(ctx:RecordIndex,writer:string,relocs:string){
    const s=ctx.scope;
    function dep(path:string,kind:string,pkg="gimli-0.33.0",scope:RecordScope=s){
        const parts=path.split("::"),d=scope.find(parts);
        need(d&&d.name===parts.at(-1)&&d.kind===kind&&d.owner.registry===pkg,"writer input "+path);
        return source(d.owner);
    }
    const owner=definition(s,"DebugContext","struct","rustc_codegen_cranelift::debuginfo");
    signature(owner,"pub(crate) struct DebugContext{endian:RunTimeEndian,dwarf:DwarfUnit,unit_range_list:RangeList,");
    const object=definition(s,"WriteDebugInfo","trait",owner.id+"::object");
    need(ctx.load(object)?.includes("export const WriteDebugInfo:WriteDebugInfo<Id>="),"missing object writer");
    ctx.link(object);
    dep("FxHashMap","type","rustc-hash-2.1.4");
    dep("ObjectProduct","struct","cranelift-object-0.138.0");
    for(const [id,index] of [["FuncId","0"],["DataId","1"]]){
        const module=dep(id,"struct","cranelift-module-0.138.0");
        requireCode(module,"impl From<"+id+"> for ModuleRelocTarget{fn from(id:"+id+")->Self{Self::User{namespace:"+index+",index:id.0,}}}");
    }
    requireCode(dep("cranelift_jit::JITModule","struct","cranelift-jit-0.138.0"),
        "pub fn get_address(&self,name:&ModuleRelocTarget)->*const u8");
    dep("object::RelocationKind","enum","object-0.40.0");
    dep("SectionId","enum");
    requireCode(dep("Address","enum"),"pub enum Address{Constant(u64),Symbol{symbol:usize,addend:i64,},}");
    requireCode(dep("Result","type"),"pub type Result<T> =result::Result<T,Error>;");
    requireCode(dep("RunTimeEndian","enum"),"pub enum RunTimeEndian{Little,Big,}");
    const dwarf=dep("DwarfUnit","struct",undefined,owner);
    requireCode(dwarf,"pub unit:Unit,");
    requireCode(dwarf,"pub fn write<W:Writer>(&mut self,sections:&mut Sections<W>)->Result<()>");
    const ranges=dep("RangeList","struct",undefined,owner);
    requireCode(ranges,"pub struct RangeList(pub Vec<Range>);");
    requireCode(ranges,"pub fn add(&mut self,range_list:RangeList)->RangeListId");
    const unit=dep("AttributeValue","enum");
    for(const sig of ["pub fn root(&self)->UnitEntryId","pub ranges:RangeListTable,","RangeListRef(RangeListId)",
        "pub fn get_mut(&mut self,id:UnitEntryId)->&mut DebuggingInformationEntry",
        "pub fn set(&mut self,name:constants::DwAt,value:AttributeValue)"])requireCode(unit,sig);
    const constants=dep("gimli::DwEhPe","struct");
    for(const pair of ["DW_AT_ranges=0x55","DW_EH_PE_absptr=0x0","DW_EH_PE_pcrel=0x10",
        "DW_EH_PE_sdata4=0x0b","DW_EH_PE_sdata8=0x0c"])requireCode(constants,pair);
    const endian=dep("EndianVec","struct");
    for(const sig of ["pub fn new(endian:Endian)->EndianVec<Endian>","pub fn slice(&self)->&[u8]",
        "pub fn into_vec(self)->Vec<u8>","pub fn take(&mut self)->Vec<u8>",
        "fn write_at(&mut self,offset:usize,bytes:&[u8])->Result<()>"])requireCode(endian,sig);
    const w=dep("Writer","trait");
    for(const sig of [
        "fn write_address(&mut self,address:Address,size:u8)->Result<()>",
        "fn write_offset(&mut self,val:usize,_section:SectionId,size:u8)->Result<()>",
        "fn write_offset_at(&mut self,offset:usize,val:usize,_section:SectionId,size:u8,)->Result<()>",
        "fn write_eh_pointer(&mut self,address:Address,eh_pe:constants::DwEhPe,size:u8,)->Result<()>",
        "fn write_eh_pointer_data(&mut self,val:u64,format:constants::DwEhPe,size:u8,)->Result<()>",
    ])requireCode(w,sig);
    requireCode(w,"fn write_udata_at(&mut self,offset:usize,val:u64,size:u8)->Result<()>");
    requireCode(w,"fn write_udata(&mut self,val:u64,size:u8)->Result<()>");
    const sections=dep("Sections","struct");
    requireCode(sections,"pub fn new(section:W)->Self");
    const sequence="debug_abbrev debug_str debug_line_str debug_line debug_ranges debug_rnglists debug_loc debug_loclists debug_info debug_frame eh_frame";
    const order=sequence.split(" ").map(n=>"f!(self."+n+")?;").join("");
    const end=requireCode(sections,order);
    requireCode(sections.slice(end),order);
    ctx.provide(s,"api",`
import {SectionSet,RunTimeEndian,assert} from "@rc2ts/dwarf";
import {SectionId} from "${ctx.relative(object,"api")}";
import {${writer}} from "${ctx.relative(s)}";
export type Sections=SectionSet<${writer}>;
export const Sections={
    new(seed:${writer}){
        assert(seed.len()===0&&seed.${relocs}.length===0);
        return new SectionSet([SectionId.DebugAbbrev,SectionId.DebugStr,SectionId.DebugLineStr,SectionId.DebugLine,SectionId.DebugRanges,SectionId.DebugRngLists,SectionId.DebugLoc,SectionId.DebugLocLists,SectionId.DebugInfo,SectionId.DebugFrame,SectionId.EhFrame],()=>${writer}.new(seed.endian()),seed);
    }
};
export type RangeList={clone():RangeList};
export interface DebugContext{
    endian:RunTimeEndian;
    unit_range_list:RangeList;
    dwarf:{
        unit:{
            ranges:{add(list:RangeList):number};
            root():number;
            get_mut(root:number):{set(attr:number,value:{RangeListRef:number}):void};
        };
        write(sections:Sections):{unwrap():void};
    };
}
`);
    return {api:ctx.relative(s,"api"),object};
}
