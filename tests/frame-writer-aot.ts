import {gimli,retained,type Address} from "../src/host-frame";
import {Product} from "./relocation-aot";
import {Module as JIT} from "./debug-writer-aot";
import {FuncId,DataId} from "../output/rustc_codegen_cranelift/src/debuginfo/object.api";
import {UnwindContext} from "../output/rustc_codegen_cranelift/src/debuginfo/unwind";
import {type CommonInformationEntry,type FrameDescriptionEntry,type EhFrame,type Module,type DataDescription,type Context,type Runtime,type Signature,type CallSite,CallConv,Endianness,Linkage,unwinding} from "../output/rustc_codegen_cranelift/src/debuginfo/unwind.api";
class Tag{constructor(private readonly tag:number){}as_u32(){return this.tag;}}
class LandingPad{constructor(private readonly offset:number){}as_offset(){return this.offset;}}
class Data implements DataDescription{
    bytes=new Uint8Array(0);
    section="";
    refs:number[]=[];
    define(bytes:Uint8Array){this.bytes=bytes.slice();}
    set_custom_section(section:string){this.section=section;}
    write_function_addr(offset:number,func:number){this.refs.push(offset,func);}
    write_data_addr(offset:number,data:number,addend:bigint){this.refs.push(offset,data,Number(addend));}
}
class Descriptions{
    constructor(readonly owner:Input){}
    new(){const d=new Data();this.owner.data.push(d);return d;}
}
class Params{
    new(value_type:number){return {value_type};}
}
class FunctionResult{is_err(){return false;}unwrap(){return FuncId.from_u32(39);}}
class DataResult{is_err(){return false;}constructor(readonly id:number){}unwrap(){return DataId.from_u32(this.id);}}
export class Input implements Module,Runtime{
    architecture="Aarch64";
    operating_system="Linux";
    little=true;
    cie=true;
    fde:FrameDescriptionEntry|null=null;
    initial:Address={Constant:0n};
    common:CommonInformationEntry={fde_address_encoding:gimli.DW_EH_PE_absptr,lsda_encoding:null,personality:null};
    FrameTable={default:()=>this};
    DataDescription=new Descriptions(this);
    types={I32:0x76,I64:0x77};
    AbiParam=new Params();
    default_call_conv=CallConv.SystemV;
    log:string[]=[];
    data:Data[]=[];
    isa(){return this;}
    triple(){return this;}
    target_config(){return this;}
    frontend_config(){return this;}
    endianness(){return this.little?Endianness.Little:Endianness.Big;}
    create_systemv_cie(){return this.cie?this.common:null;}
    pointer_bytes(){return 8;}
    pointer_type(){return this.types.I64;}
    declare_function(name:string,linkage:Linkage,sig:Signature){
        this.log.push(name,String(linkage),String(sig.call_conv));
        for(const p of sig.params)this.log.push(String(p.value_type));
        for(const r of sig.returns)this.log.push(String(r.value_type));
        return new FunctionResult();
    }
    declare_data(name:string,linkage:Linkage,writable:boolean,tls:boolean){
        this.log.push(name,String(linkage),String(writable),String(tls));
        return new DataResult(41);
    }
    declare_anonymous_data(writable:boolean,tls:boolean){
        this.log.push(String(writable),String(tls));
        return new DataResult(45);
    }
    declare_func_in_data(id:FuncId){return id.func;}
    declare_data_in_data(id:DataId){return id.data;}
    define_data(id:DataId){this.log.push("define"+id.data);return this;}
    is_err(){return false;}
    unwrap(){}
    add_cie(cie:CommonInformationEntry){if(cie!==this.common)throw Error("wrong CIE");return 2;}
    add_fde(cie:number,fde:FrameDescriptionEntry){if(cie!==2)throw Error("wrong CIE id");this.fde=fde;}
    write_eh_frame(eh:EhFrame){
        if(this.fde){
            // Inject an external frame table writer with one absolute FDE relocation.
            eh._0.write(new Uint8Array([12,0,0,0,0,0,0,0,1,0,1,120,16,0,0,0,20,0,0,0,20,0,0,0]));
            eh._0.write_address(this.initial,8);
            eh._0.write_udata(64n,8);
        }
        return this;
    }
    to_fde(address:Address){this.initial=address;return {lsda:null};}
    sites:CallSite[]=[
        {ret_addr:5,exception_handlers:[]},
        {ret_addr:10,exception_handlers:[{kind:"Tag",tag:new Tag(0),landingpad:new LandingPad(37)}]},
        {ret_addr:16,exception_handlers:[{kind:"Tag",tag:new Tag(1),landingpad:new LandingPad(42)}]},
    ];
    context(){
        const compiled={
            code_buffer:()=>new Uint8Array(73),
            create_unwind_info:()=>({unwrap:()=>({kind:"SystemV" as const,value:this})}),
            buffer:{call_sites:()=>this.sites},
        };
        return {compiled_code:()=>({unwrap:()=>compiled})} satisfies Context;
    }
    prepare(pic=false){
        const ctx=UnwindContext.new(this,"personality",pic,this);
        ctx.add_function(this,FuncId.from_u32(29),this.context());
        return ctx;
    }
    abi="C" as const;
    bytes=new Uint8Array(0);
    __register_frame(bytes:Uint8Array){
        if(!retained(bytes))throw Error("unretained");
        this.bytes=bytes.slice();
    }
}
export function runFrame(){
    const a=new Input(),b=new Input(),c=new Input(),p=new Product();
    a.prepare().register_jit(new JIT(),a);
    b.architecture="X86_64";
    b.prepare(true).emit(p);
    c.prepare(true);
    const pe=(s:Input)=>s.common.personality?.[0]._0??0;
    return [unwinding,a.bytes.length,a.bytes[24],a.bytes[25],a.bytes[43],p.writes.length,a.data.length,pe(a),pe(b),pe(c)].join();
}
if(import.meta.main)console.log(runFrame());
