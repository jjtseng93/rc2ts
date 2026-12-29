import type {RecordScope} from "./record-index";
import {source,requireCode} from "./jit-lanes";
import {need} from "./traversal-model";

// Check the external Writer contract as well as the defaults inherited
// by the length counter. Explicit write_eh_pointer overrides need a
// different sink; no external gimli writer is loaded at runtime.
export function gimliInputs(s:RecordScope){
    function dep(path:string,kind:string,owner:string){
        const names=path.split("::"),b=s.find(names);
        need(b?.kind===kind&&b.name===names.at(-1)&&b.owner.id==="gimli::"+owner&&
            b.owner.registry==="gimli-0.33.0","gimli input "+path);
        return b.owner;
    }
    requireCode(source(dep("LittleEndian","struct","endianity")),"pub struct LittleEndian;");
    const common=source(dep("Encoding","struct","common"));
    requireCode(common,"pub struct Encoding{pub address_size:u8,pub format:Format,pub version:u16,}");
    requireCode(common,"pub enum Format{Dwarf64=8,Dwarf32=4,}");
    requireCode(source(dep("Address","enum","write")),"pub enum Address{Constant(u64),Symbol{symbol:usize,addend:i64,},}");
    requireCode(source(dep("gimli::write::Result","type","write")),"pub type Result<T> =result::Result<T,Error>;");
    const c=source(dep("gimli::DwEhPe","struct","constants"));
    for(const k of ["DW_EH_PE_uleb128","DW_EH_PE_omit"])dep(k,"const","constants");
    requireCode(c,"const DW_EH_PE_FORMAT_MASK:u8=0b0000_1111;");
    requireCode(c,"const DW_EH_PE_APPLICATION_MASK:u8=0b0111_0000;");
    requireCode(c,"pub fn format(self)->DwEhPe{DwEhPe(self.0&DW_EH_PE_FORMAT_MASK)}");
    requireCode(c,"pub fn application(self)->DwEhPe{DwEhPe(self.0&DW_EH_PE_APPLICATION_MASK)}");
    requireCode(c,`DwEhPe(u8){
        DW_EH_PE_uleb128=0x1,DW_EH_PE_udata2=0x2,DW_EH_PE_udata4=0x3,DW_EH_PE_udata8=0x4,
        DW_EH_PE_sleb128=0x9,DW_EH_PE_sdata2=0x0a,DW_EH_PE_sdata4=0x0b,DW_EH_PE_sdata8=0x0c,
        DW_EH_PE_pcrel=0x10,DW_EH_PE_textrel=0x20,DW_EH_PE_datarel=0x30,DW_EH_PE_funcrel=0x40,
        DW_EH_PE_aligned=0x50,DW_EH_PE_indirect=0x80,DW_EH_PE_absptr=0x0,DW_EH_PE_omit=0xff,
    }`);
    const leb=source(dep("gimli::leb128::write::uleb128_size","fn","leb128::write").parent?.());
    dep("gimli::leb128::write::sleb128_size","fn","leb128::write");
    requireCode(leb,`pub fn uleb128_size(mut val:u64)->usize{
        let mut size=0;loop{val>>=7;size+=1;if val==0{return size;}}
    }`);
    requireCode(leb,`pub fn sleb128_size(mut val:i64)->usize{
        let mut size=0;loop{val>>=6;let done=val==0||val== -1;val>>=1;size+=1;if done{return size;}}
    }`);
    const methods=source(dep("Writer","trait","write::writer"));
    requireCode(methods,`pub trait Writer{
        type Endian:Endianity;
        fn endian(&self)->Self::Endian;
        fn len(&self)->usize;
        fn write(&mut self,bytes:&[u8])->Result<()>;
        fn write_at(&mut self,offset:usize,bytes:&[u8])->Result<()>;
    `);
    requireCode(methods,"fn write_u8(&mut self,val:u8)->Result<()>{let bytes=[val];self.write(&bytes)}");
    for(const [kind,ty] of [["unsigned","u64"],["signed","i64"]]){
        requireCode(methods,`fn write_${kind[0]}leb128(&mut self,val:${ty})->Result<()>{self.write(Leb128::${kind}(val).bytes())}`);
    }
    requireCode(methods,`fn write_eh_pointer(&mut self,address:Address,eh_pe:constants::DwEhPe,size:u8,)->Result<()>{
        match address {
            Address::Constant(val)=>{
                let val=match eh_pe.application(){
                    constants::DW_EH_PE_absptr=>val,
                    constants::DW_EH_PE_pcrel=>{let offset=self.len() as u64;val.wrapping_sub(offset)}
                    _=>{return Err(Error::UnsupportedPointerEncoding(eh_pe));}
                };
                self.write_eh_pointer_data(val,eh_pe.format(),size)
            }
            Address::Symbol{..}=>Err(Error::InvalidAddress),
        }
    }`);
    for(const [kind,code] of [["absptr","self.write_udata(val,size)"],["uleb128","self.write_uleb128(val)"],
        ["sleb128","self.write_sleb128(val as i64)"]]){
        requireCode(methods,"constants::DW_EH_PE_"+kind+"=>"+code+",");
    }
    for(const n of [2,4,8]){
        requireCode(methods,`constants::DW_EH_PE_udata${n}=>self.write_udata(val,${n}),`);
        requireCode(methods,`constants::DW_EH_PE_sdata${n}=>self.write_sdata(val as i64,${n}),`);
    }
}
