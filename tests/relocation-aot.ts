import {WriteDebugInfo} from "../output/rustc_codegen_cranelift/src/debuginfo/object";
import {
    type ObjectWriter,type ObjectProduct,object,BinaryFormat,type DataId,type FuncId,
    StandardSection,StandardSegment,SectionKind,SectionId,FxHashMap,
    type Relocation,DebugRelocName,type DebugReloc,RelocationKind,
} from "../output/rustc_codegen_cranelift/src/debuginfo/object.api";
type Id=object.write.SectionId;
type Sym=object.write.SymbolId;
type Pair=[Id,Sym];
class Section{
    data=new Uint8Array();
    align=0n;
    set_data(data:Uint8Array,align:bigint){this.data=data.slice();this.align=align;}
}
export class Product implements ObjectProduct,ObjectWriter{
    get object(){return this;}
    fmt=BinaryFormat.Elf;
    sections:Section[]=[];
    symbols:Sym[]=[];
    writes:Relocation[]=[];
    names:Uint8Array[]=[];
    kinds:SectionKind[]=[];
    log:string[]=[];
    reject=false;
    relative:[Sym,bigint]|null=null;
    format(){return this.fmt;}
    segment_name(segment:StandardSegment){
        if(segment!==StandardSegment.Debug)throw Error("bad debug segment");
        return new Uint8Array([68,66,71]);
    }
    section_id(section:StandardSection){
        if(section!==StandardSection.EhFrame)throw Error("bad standard section");
        return this.insert(new Uint8Array(Buffer.from(".eh_frame")),SectionKind.ReadOnlyData);
    }
    private insert(name:Uint8Array,kind:SectionKind){
        const n=this.names.length;
        this.names.push(name);this.kinds.push(kind);
        this.sections.push(new Section());
        this.symbols.push(new object.write.SymbolId(BigInt(n+21)));
        return new object.write.SectionId(BigInt(n));
    }
    add_section(segment:Uint8Array,name:Uint8Array,kind:SectionKind){
        if(segment.join()!=="68,66,71")throw Error("bad segment");
        return this.insert(name,kind);
    }
    section_mut(id:Id){return this.sections[Number(id.section)];}
    section_symbol(id:Id){return this.symbols[Number(id.section)];}
    data_symbol(id:DataId){this.log.push("data"+id.data);return new object.write.SymbolId(BigInt(100+id.data));}
    function_symbol(id:FuncId){this.log.push("func"+id.func);return new object.write.SymbolId(BigInt(200+id.func));}
    symbol_section_and_offset(id:Sym){this.log.push("base"+id.symbol);return this;}
    unwrap_or(other:[Sym,bigint]):[Sym,bigint]{return this.relative??other;}
    add_relocation(id:Id,relocation:Relocation){
        this.log.push("reloc"+id.section);
        if(!this.reject)this.writes.push(relocation);
        return this;
    }
    unwrap(){if(this.reject)throw Error("rejected relocation");}
}
export function run(){
    const p=new Product();
    const info=WriteDebugInfo.add_debug_section(p,SectionId.DebugInfo,new Uint8Array([1]));
    p.fmt=BinaryFormat.MachO;
    const text=WriteDebugInfo.add_debug_section(p,SectionId.DebugStr,new Uint8Array([2,3]));
    const map=new FxHashMap<SectionId,Pair>();
    map.insert(SectionId.DebugStr,text);
    const r:DebugReloc={offset:0,size:8,name:{tag:DebugRelocName.Section,id:SectionId.DebugStr},kind:RelocationKind.Absolute,addend:-2n};
    WriteDebugInfo.add_debug_reloc(p,map,info,r,false);
    r.name={tag:DebugRelocName.Symbol,id:13n};
    WriteDebugInfo.add_debug_reloc(p,map,info,r,false);
    r.name={tag:DebugRelocName.Symbol,id:0x80000005n};
    p.relative=[info[1],9n];
    WriteDebugInfo.add_debug_reloc(p,map,info,r,true);
    return p.names[0].join()+" "+p.names[1].join()+" "+p.log.join()+" "+p.writes[2].addend;
}
if(import.meta.main)console.log(run());
