import {read,print,type Captures} from "./choice-head";
import {sections,distinct} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import {debugInputs} from "./debug-inputs";

// Transcribe a pair of functions which pack distinct ID namespaces
// into a symbol, a two-pass section traversal, and the Writer overrides.
// The absolute and relative arms use different byte widths. Only the
// default Writer uses val - offset; some overrides do offset - val.
export function debugWriters(t:Row,get:()=>RecordIndex){
    if(!["write_udata_at","write_eh_pointer","Sections","DW_AT_ranges","ObjectProduct"].every(word=>t.includes(word)))return;
    const m=sections(t);
    read(m.imports,`use cranelift_module::{DataId, FuncId};
use cranelift_object::ObjectProduct;
use gimli::write::{Address, AttributeValue, EndianVec, Result, Sections, Writer};
use gimli::{RunTimeEndian, SectionId};
use rustc_data_structures::fx::FxHashMap;
use super::DebugContext;
use super::object::WriteDebugInfo;`);
    const ctx=get(),s=ctx.scope;
    const out=[...m.header];
    let i=0,c:Captures={};
    function item(rust:string,ts:string){
        const d=m.items[i++];
        need(d,"writer declaration");
        c=read(d.body,rust,c);
        out.push(...d.docs,...d.comments,print(c,ts));
    }
    item(`pub(super) fn @address_for_func(@func_id: FuncId) -> Address {
    let symbol = @func_id.as_u32();
    assert!(symbol & 1 << 31 == 0);
    Address::Symbol { symbol: symbol as usize, addend: 0 }
}`,`export function @address_for_func(@func_id:FuncId):Address{
    let symbol=@func_id.as_u32();
    assert((symbol&1<<31)==0);
    return {Symbol:{symbol:BigInt(symbol),addend:0n}};
}`);
    item(`pub(super) fn @address_for_data(@data_id: DataId) -> Address {
    let symbol = @data_id.as_u32();
    assert!(symbol & 1 << 31 == 0);
    Address::Symbol { symbol: (symbol | 1 << 31) as usize, addend: 0 }
}`,`export function @address_for_data(@data_id:DataId):Address{
    let symbol=@data_id.as_u32();
    assert((symbol&1<<31)==0);
    return {Symbol:{symbol:BigInt((symbol|1<<31)>>>0),addend:0n}};
}`);
    item(`impl DebugContext {
    pub(crate) fn @emit(&mut self, product: &mut ObjectProduct) {
        let @unit_range_list_id = self.dwarf.unit.ranges.add(self.unit_range_list.clone());
        let root = self.dwarf.unit.root();
        let root = self.dwarf.unit.get_mut(root);
        root.set(gimli::DW_AT_ranges, AttributeValue::RangeListRef(@unit_range_list_id));
        let mut sections = Sections::new(@WriterRelocate::new(self.endian));
        self.dwarf.write(&mut sections).unwrap();
        let mut @section_map = FxHashMap::default();
        let _: Result<()> = sections.for_each_mut(|@id, section| {
            if !section.writer.slice().is_empty() {
                let section_id = product.add_debug_section(@id, section.writer.take());
                @section_map.insert(@id, section_id);
            }
            Ok(())
        });
        let _: Result<()> = sections.for_each(|@id, section| {
            if let Some(section_id) = @section_map.get(&@id) {
                for @reloc in &section.@relocs {
                    product.add_debug_reloc(&@section_map, section_id, @reloc, true);
                }
            }
            Ok(())
        });
    }
}`,`export function @emit(self:DebugContext,product:ObjectProduct){
    let @unit_range_list_id=self.dwarf.unit.ranges.add(self.unit_range_list.clone());
    let root=self.dwarf.unit.root();
    self.dwarf.unit.get_mut(root).set(gimli.DW_AT_ranges,AttributeValue.RangeListRef(@unit_range_list_id));
    let sections=Sections.new(@WriterRelocate.new(self.endian));
    self.dwarf.write(sections).unwrap();
    let @section_map=new FxHashMap<SectionId,[object.write.SectionId,object.write.SymbolId]>();
    sections.for_each_mut((@id,section)=>{
        if(section.writer.slice().length){
            let section_id=WriteDebugInfo.add_debug_section(product,@id,section.writer.take());
            @section_map.insert(@id,section_id);
        }
    });
    sections.for_each((@id,section)=>{
        let section_id=@section_map.get(@id).value();
        if(section_id){
            for(let @reloc of section.@relocs){
                WriteDebugInfo.add_debug_reloc(product,@section_map,section_id,@reloc,true);
            }
        }
    });
}`);
    item(`#[derive(Clone)]
pub(crate) struct DebugReloc {
    pub(crate) offset: u32,
    pub(crate) size: u8,
    pub(crate) name: DebugRelocName,
    pub(crate) addend: i64,
    pub(crate) kind: object::RelocationKind,
}`,`export type DebugReloc={
    offset:number,
    size:u8,
    name:DebugRelocName,
    addend:bigint,
    kind:RelocationKind,
};`);
    item(`#[derive(Clone)]
pub(crate) enum DebugRelocName {
    Section(SectionId),
    Symbol(usize),
}`,`export const DebugRelocName=Tag;
export type DebugRelocName={tag:Tag.Section,id:SectionId}|{tag:Tag.Symbol,id:bigint};`);
    item(`#[derive(Clone)]
pub(super) struct @WriterRelocate {
    pub(super) @relocs: Vec<DebugReloc>,
    pub(super) writer: EndianVec<RunTimeEndian>,
}`,`export class @WriterRelocate extends Writer{
    constructor(public @relocs:Vec<DebugReloc>,public writer:EndianVec<RunTimeEndian>){super();}`);
    item(`impl @WriterRelocate {
    pub(super) fn new(endian: RunTimeEndian) -> Self {
        @WriterRelocate { @relocs: Vec::new(), writer: EndianVec::new(endian) }
    }
    pub(super) fn @relocate_for_jit(mut self, @jit_module: &cranelift_jit::JITModule) -> Vec<u8> {
        for @reloc in self.@relocs.drain(..) {
            match @reloc.name {
                super::DebugRelocName::Section(_) => unreachable!(),
                super::DebugRelocName::Symbol(sym) => {
                    let addr = if sym & 1 << 31 == 0 {
                        let @func_id = FuncId::from_u32(sym.try_into().unwrap());
                        @jit_module.get_address(&@func_id.into())
                    } else {
                        let @data_id = DataId::from_u32(u32::try_from(sym).unwrap() & !(1 << 31));
                        @jit_module.get_address(&@data_id.into())
                    };
                    let val = (addr as u64 as i64 + @reloc.addend) as u64;
                    self.writer.write_udata_at(@reloc.offset as usize, val, @reloc.size).unwrap();
                }
            }
        }
        self.writer.into_vec()
    }
}`,`    static new(endian:RunTimeEndian){
        return new @WriterRelocate([],EndianVec.new(endian));
    }
    @relocate_for_jit(@jit_module:cranelift_jit.JITModule):Uint8Array{
        let self=this;
        for(let @reloc of self.@relocs.splice(0)){
            if(@reloc.name.tag===DebugRelocName.Section)throw Error("unreachable");
            let sym=BigInt(@reloc.name.id);
            let addr;
            if((sym&1n<<31n)==0n){
                let @func_id=FuncId.from_u32(u32.try_from(sym).unwrap());
                addr=@jit_module.get_address(@func_id.into());
            }else{
                let @data_id=DataId.from_u32(u32.try_from(sym).unwrap()&~(1<<31));
                addr=@jit_module.get_address(@data_id.into());
            }
            let val=BigInt.asUintN(64,i64.add(BigInt.asIntN(64,addr),@reloc.addend));
            gimli.write.unwrap(()=>self.writer.write_udata_at(@reloc.offset,val,@reloc.size));
        }
        return self.writer.into_vec();
    }`);
    item(`impl Writer for @WriterRelocate {
    type Endian = RunTimeEndian;
    fn endian(&self) -> Self::Endian {
        self.writer.endian()
    }
    fn len(&self) -> usize {
        self.writer.len()
    }
    fn write(&mut self, bytes: &[u8]) -> Result<()> {
        self.writer.write(bytes)
    }
    fn write_at(&mut self, offset: usize, bytes: &[u8]) -> Result<()> {
        self.writer.write_at(offset, bytes)
    }
    fn write_address(&mut self, address: Address, size: u8) -> Result<()> {
        match address {
            Address::Constant(val) => self.write_udata(val, size),
            Address::Symbol { symbol, addend } => {
                let offset = self.len() as u64;
                self.@relocs.push(DebugReloc {
                    offset: offset as u32,
                    size,
                    name: DebugRelocName::Symbol(symbol),
                    addend,
                    kind: object::RelocationKind::Absolute,
                });
                self.write_udata(0, size)
            }
        }
    }
    fn write_offset(&mut self, val: usize, section: SectionId, size: u8) -> Result<()> {
        let offset = self.len() as u32;
        self.@relocs.push(DebugReloc {
            offset,
            size,
            name: DebugRelocName::Section(section),
            addend: val as i64,
            kind: object::RelocationKind::Absolute,
        });
        self.write_udata(0, size)
    }
    fn write_offset_at(
        &mut self,
        offset: usize,
        val: usize,
        section: SectionId,
        size: u8,
    ) -> Result<()> {
        self.@relocs.push(DebugReloc {
            offset: offset as u32,
            size,
            name: DebugRelocName::Section(section),
            addend: val as i64,
            kind: object::RelocationKind::Absolute,
        });
        self.write_udata_at(offset, 0, size)
    }
    fn write_eh_pointer(&mut self, address: Address, @eh_pe: gimli::DwEhPe, size: u8) -> Result<()> {
        match address {
            Address::Constant(val) => {
                let val = match @eh_pe.application() {
                    gimli::DW_EH_PE_absptr => val,
                    gimli::DW_EH_PE_pcrel => {
                        let offset = self.len() as u64;
                        offset.wrapping_sub(val)
                    }
                    _ => {
                        return Err(gimli::write::Error::UnsupportedPointerEncoding(@eh_pe));
                    }
                };
                self.write_eh_pointer_data(val, @eh_pe.format(), size)
            }
            Address::Symbol { symbol, addend } => match @eh_pe.application() {
                gimli::DW_EH_PE_pcrel => {
                    let size = match @eh_pe.format() {
                        gimli::DW_EH_PE_sdata4 => 4,
                        gimli::DW_EH_PE_sdata8 => 8,
                        _ => return Err(gimli::write::Error::UnsupportedPointerEncoding(@eh_pe)),
                    };
                    self.@relocs.push(DebugReloc {
                        offset: self.len() as u32,
                        size,
                        name: DebugRelocName::Symbol(symbol),
                        addend,
                        kind: object::RelocationKind::Relative,
                    });
                    self.write_udata(0, size)
                }
                gimli::DW_EH_PE_absptr => {
                    self.@relocs.push(DebugReloc {
                        offset: self.len() as u32,
                        size,
                        name: DebugRelocName::Symbol(symbol),
                        addend,
                        kind: object::RelocationKind::Absolute,
                    });
                    self.write_udata(0, size)
                }
                _ => Err(gimli::write::Error::UnsupportedPointerEncoding(@eh_pe)),
            },
        }
    }
}`,`    endian():RunTimeEndian{return this.writer.endian();}
    len():usize{return this.writer.len();}
    write(bytes:Uint8Array):Result<void>{this.writer.write(bytes);}
    write_at(offset:usize,bytes:Uint8Array):Result<void>{this.writer.write_at(offset,bytes);}
    write_address(address:Address,size:u8):Result<void>{
        let self=this;
        if("Constant"in address)return self.write_udata(address.Constant,size);
        let {symbol,addend}=address.Symbol;
        let offset=self.len();
        self.@relocs.push({
            offset:offset>>>0,size,name:{tag:DebugRelocName.Symbol,id:symbol},
            addend,kind:RelocationKind.Absolute,
        });
        self.write_udata(0n,size);
    }
    write_offset(val:bigint,section:SectionId,size:u8):Result<void>{
        let self=this;
        let offset=self.len()>>>0;
        self.@relocs.push({
            offset,size,name:{tag:DebugRelocName.Section,id:section},
            addend:BigInt.asIntN(64,val),kind:RelocationKind.Absolute,
        });
        self.write_udata(0n,size);
    }
    write_offset_at(offset:usize,val:bigint,section:SectionId,size:u8):Result<void>{
        let self=this;
        self.@relocs.push({
            offset:offset>>>0,size,name:{tag:DebugRelocName.Section,id:section},
            addend:BigInt.asIntN(64,val),kind:RelocationKind.Absolute,
        });
        self.write_udata_at(offset,0n,size);
    }
    write_eh_pointer(address:Address,@eh_pe:gimli.DwEhPe,size:u8):Result<void>{
        let self=this;
        if("Constant"in address){
            let val=address.Constant;
            switch(@eh_pe.application()){
            case gimli.DW_EH_PE_absptr:break;
            case gimli.DW_EH_PE_pcrel:{
                let offset=u64(self.len());
                val=BigInt.asUintN(64,offset-val);
                break;
            }
            default: throw gimli.write.Error.UnsupportedPointerEncoding(@eh_pe);
            }
            return self.write_eh_pointer_data(val,@eh_pe.format(),size);
        }
        let {symbol,addend}=address.Symbol;
        switch(@eh_pe.application()){
        case gimli.DW_EH_PE_pcrel:{
            let size;
            switch(@eh_pe.format()){
            case gimli.DW_EH_PE_sdata4:size=4;break;
            case gimli.DW_EH_PE_sdata8:size=8;break;
            default:throw gimli.write.Error.UnsupportedPointerEncoding(@eh_pe);
            }
            self.@relocs.push({
                offset:self.len()>>>0,size,name:{tag:DebugRelocName.Symbol,id:symbol},
                addend,kind:RelocationKind.Relative,
            });
            return self.write_udata(0n,size);
        }
        case gimli.DW_EH_PE_absptr:
            self.@relocs.push({
                offset:self.len()>>>0,size,name:{tag:DebugRelocName.Symbol,id:symbol},
                addend,kind:RelocationKind.Absolute,
            });
            return self.write_udata(0n,size);
        default:throw gimli.write.Error.UnsupportedPointerEncoding(@eh_pe);
        }
    }
}`);
    need(i===m.items.length,"extra writer items");
    distinct([c.address_for_func[0],c.address_for_data[0],c.emit[0],c.WriterRelocate[0]]);
    const {object,api}=debugInputs(ctx,c.WriterRelocate[0],c.relocs[0]);
    out.splice(m.header.length,0,`import {DataId, FuncId, ObjectProduct, SectionId, FxHashMap, i64, u32, RelocationKind, DebugRelocName as Tag,object} from "${ctx.relative(object,"api")}";
import {Address, AttributeValue, EndianVec, Result, Writer, RunTimeEndian, gimli, u64, usize, Vec, u8, cranelift_jit, assert} from "@rc2ts/dwarf";
import {DebugContext,Sections} from "${api}";
import {WriteDebugInfo} from "${ctx.relative(object)}";`);
    return [...out,...m.footer].join("\n")+"\n";
}
