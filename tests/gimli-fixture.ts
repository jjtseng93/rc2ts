// Contract subset of gimli 0.33.0 for isolated resolution. No package or
// compiler invocation is needed to run the emitter tests.
import {join} from "node:path";
export async function gimliDep(dir:string,drift=false){
    const g=join(dir,"gimli");
    await Bun.write(join(g,"Cargo.toml"),'[package]\nname="gimli"\nversion="0.33.0"\nedition="2021"');
    async function file(id:string,s:string){await Bun.write(join(g,"src",id+".rs"),s);}
    await file("lib",`mod common;mod endianity;pub mod constants;pub mod leb128;pub mod write;
        pub use crate::common::*;pub use crate::endianity::*;pub use crate::constants::*;`);
    await file("endianity","pub struct LittleEndian;");
    await file("common",`pub enum Format{Dwarf64=8,Dwarf32=4,}
        pub struct Encoding{pub address_size:u8,pub format:Format,pub version:u16,}`);
    await file("constants",`
        macro_rules! dw {
            ($s:ident($ty:ty){$($id:ident=$value:expr,)+})=>{
                pub struct $s(pub $ty);
                $(pub const $id:$s=$s($value);)+
            };
        }
        dw!(DwEhPe(u8){
            DW_EH_PE_uleb128=0x1,DW_EH_PE_udata2=0x2,DW_EH_PE_udata4=0x3,DW_EH_PE_udata8=0x4,
            DW_EH_PE_sleb128=0x9,DW_EH_PE_sdata2=0x0a,DW_EH_PE_sdata4=0x0b,DW_EH_PE_sdata8=0x0c,
            DW_EH_PE_pcrel=0x10,DW_EH_PE_textrel=0x20,DW_EH_PE_datarel=0x30,DW_EH_PE_funcrel=0x40,
            DW_EH_PE_aligned=0x50,DW_EH_PE_indirect=0x80,DW_EH_PE_absptr=0x0,DW_EH_PE_omit=${drift?"0xfe":"0xff"},
        });
        const DW_EH_PE_FORMAT_MASK:u8=0b0000_1111;
        const DW_EH_PE_APPLICATION_MASK:u8=0b0111_0000;
        impl DwEhPe{
            pub fn format(self)->DwEhPe{DwEhPe(self.0&DW_EH_PE_FORMAT_MASK)}
            pub fn application(self)->DwEhPe{DwEhPe(self.0&DW_EH_PE_APPLICATION_MASK)}
        }`);
    await file("leb128",`pub mod write{
        pub fn uleb128_size(mut val:u64)->usize{let mut size=0;loop{val>>=7;size+=1;if val==0{return size;}}}
        pub fn sleb128_size(mut val:i64)->usize{let mut size=0;loop{val>>=6;let done=val==0||val== -1;val>>=1;size+=1;if done{return size;}}}
    }`);
    await file("write/mod",`mod writer;pub use self::writer::Writer;
        pub type Result<T> = result::Result<T, Error>;
        pub enum Address{Constant(u64),Symbol{symbol:usize,addend:i64,},}`);
    await file("write/writer",`pub trait Writer{
        type Endian:Endianity;
        fn endian(&self)->Self::Endian;
        fn len(&self)->usize;
        fn write(&mut self,bytes:&[u8])->Result<()>;
        fn write_at(&mut self,offset:usize,bytes:&[u8])->Result<()>;
        fn write_u8(&mut self,val:u8)->Result<()>{let bytes=[val];self.write(&bytes)}
        fn write_uleb128(&mut self,val:u64)->Result<()>{self.write(Leb128::unsigned(val).bytes())}
        fn write_sleb128(&mut self,val:i64)->Result<()>{self.write(Leb128::signed(val).bytes())}
        fn write_eh_pointer(&mut self,address:Address,eh_pe:constants::DwEhPe,size:u8,)->Result<()>{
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
        }
        fn write_eh_pointer_data(&mut self,val:u64,format:constants::DwEhPe,size:u8,)->Result<()>{
            match format {
                constants::DW_EH_PE_absptr=>self.write_udata(val,size),
                constants::DW_EH_PE_uleb128=>self.write_uleb128(val),
                constants::DW_EH_PE_udata2=>self.write_udata(val,2),
                constants::DW_EH_PE_udata4=>self.write_udata(val,4),
                constants::DW_EH_PE_udata8=>self.write_udata(val,8),
                constants::DW_EH_PE_sleb128=>self.write_sleb128(val as i64),
                constants::DW_EH_PE_sdata2=>self.write_sdata(val as i64,2),
                constants::DW_EH_PE_sdata4=>self.write_sdata(val as i64,4),
                constants::DW_EH_PE_sdata8=>self.write_sdata(val as i64,8),
                _=>Err(Error::UnsupportedPointerEncoding(format)),
            }
        }
    }`);
    return g;
}
