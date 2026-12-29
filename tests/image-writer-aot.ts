import {Bytes} from "../src/host-byte-ptr";
import {Input} from "./frame-writer-aot";
import {Product} from "./relocation-aot";
import {ByteVec,elf,registered,type SectionHeader,type Sym,type ImageWriter} from "../src/host-image";
import {FuncId,DataId} from "../output/rustc_codegen_cranelift/src/debuginfo/object.api";
import {CallConv,Linkage} from "../output/rustc_codegen_cranelift/src/debuginfo/unwind.api";
import {UnwindModule} from "../output/rustc_codegen_cranelift/src/unwind_module";
import {ControlPlane,type Context,type ObjectModule,type JITModule,type Runtime} from "../output/rustc_codegen_cranelift/src/unwind_module.api";

class Strtab{unwrap():[bigint,number]{return [0n,8];}}
// External writer trace. A small byte prefix and a tail marker make it
// possible to observe the header patch without implementing object::elf.
class Image implements ImageWriter{
    symbols:Sym[]=[];
    sections:SectionHeader[]=[];
    names:Uint8Array[]=[];
    sectionNames:Uint8Array[]=[];
    log:string[]=[];
    bytes=new ByteVec();
    bias=0;
    make(endian:elf.Endianness,is64:boolean,bytes:ByteVec){
        if(endian!==elf.Endianness.Little||!is64)throw Error("image width");
        this.bytes=bytes;
        return this;
    }
    unwrap(){}
    write_file_header(header:Parameters<ImageWriter["write_file_header"]>[0]){
        this.log.push("header"+header.os_abi+","+header.abi_version+","+header.e_type+","+header.e_machine);
        this.bytes.extend(new Bytes(new Uint8Array([0,0,0,0,42])));
        return this;
    }
    write_program_headers_placeholder(count:number):[bigint,bigint]{
        this.log.push("programs"+count);
        return [0n,0n];
    }
    write_null_symbol(){this.log.push("null");return 0n;}
    add_string(bytes:Uint8Array){return this.names.push(bytes);}
    string_offset(id:number|null){return id??0;}
    write_symbol(sym:Sym){this.log.push("symbol");return this.symbols.push(sym);}
    write_strtab(){this.log.push("strings");return new Strtab();}
    add_section_name(bytes:Uint8Array){this.sectionNames.push(bytes);this.log.push("text");return 9;}
    write_shstrtab(){this.log.push("shstrtab");return new Strtab();}
    write_null_section_header(){this.log.push("empty");return 0n;}
    section_name_offset(id:number|null){return id??0;}
    write_section_header(section:SectionHeader){
        this.log.push("section");return new elf.SectionIndex(this.sections.push(section)+this.bias);
    }
    write_strtab_section_header(){this.log.push("str");}
    write_symtab_section_header(count:number){this.log.push("sym"+count);}
    write_shstrtab_section_header(){this.log.push("shstr");}
    write_headers_to(buf:ByteVec,program:never[]){
        this.log.push("headers"+program.length);
        buf.extend(new Bytes(new Uint8Array([127,69,76,70])));
        return this;
    }
}
class FnDecl{linkage_name(id:FuncId){return "func🦀"+id.func;}}
class DataDecl{linkage_name(id:DataId){return "資料"+id.data;}}
class Functions{is_err(){return false;}unwrap(){return FuncId.from_u32(30);}}
export class Backend extends Input implements JITModule,ObjectModule,Runtime{
    product=new Product();
    image=new Image();
    captured=new ByteVec();
    fail=false;
    order:string[]=[];
    SinglePhaseWriter={new_single_phase:(endian:elf.Endianness,is64:boolean,bytes:ByteVec)=>this.image.make(endian,is64,bytes)};
    GdbJitImageRegistration={register:(bytes:ByteVec)=>{
        this.order.push("image");this.captured=bytes;return this.image;
    }};
    declarations(){return this;}
    get_name(name:string){return name==="D"?{Data:DataId.from_u32(9)}:null;}
    get_function_decl(_id:FuncId){return new FnDecl();}
    get_data_decl(_id:DataId){return new DataDecl();}
    declare_anonymous_function(){return new Functions();}
    define_function_with_control_plane(){this.order.push("function");return this;}
    is_err(){return this.fail;}
    get_address(){return 0x1234n;}
    get_finalized_function(id:FuncId){return 0x20000000000000n+BigInt(id.func);}
    get_finalized_data(id:DataId):[bigint,bigint]{return [0xff00000000000000n+BigInt(id.data),0x20000000000001n];}
    finalize_definitions(){this.order.push("finalize");return this;}
    __register_frame(bytes:Uint8Array){this.order.push("frame");super.__register_frame(bytes);}
    finish(){this.order.push("finish");return this.product;}
}
export function define(b:Backend,debug:boolean){
    const wrapper=UnwindModule.new(b,"personality",false,debug,b);
    const signature={params:[],returns:[],call_conv:CallConv.SystemV};
    const func=wrapper.declare_function("f",Linkage.Local,signature).unwrap();
    wrapper.declare_anonymous_function(signature).unwrap();
    const data=wrapper.declare_data("D",Linkage.Local,false,false).unwrap();
    wrapper.declare_anonymous_data(false,false).unwrap();
    wrapper.define_function_with_control_plane(func,b.context(),new ControlPlane());
    wrapper.define_data(data,b.DataDescription.new());
    return wrapper;
}
export function runImage(){
    const b=new Backend(),o=new Backend();
    const jit=define(b,true);
    const linked=jit.finalize_definitions(b);
    const product=define(o,false).finish();
    return [linked===b,b.order.join("/"),b.image.names.length,b.image.symbols.length,b.image.sections.length,registered(b.image),b.captured.bytes().data.join("-"),product===o.product&&o.product.writes.length].join();
}
if(import.meta.main)console.log(runImage());
