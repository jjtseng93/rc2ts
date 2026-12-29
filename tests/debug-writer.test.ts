import {test,expect} from "bun:test";
import {mkdtempSync,rmSync,readFileSync,appendFileSync} from "node:fs";
import {join,resolve} from "node:path";
import {tmpdir} from "node:os";
import {deriveRegistration} from "./derivation";
import {sourceOptions} from "../src/source-options";
import {hostCfg} from "../src/rust";
import {moduleIndex} from "../src/modules";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";
import {symbolDeps} from "./allocator-fixture";
import {relocationDeps} from "./relocation-fixture";
import {gimliDep} from "./gimli-fixture";
import {Context,Module,runDebug,runException} from "./debug-writer-aot";
import {Product} from "./relocation-aot";
import {gimli} from "../src/host-dwarf";
import {WriterError} from "../src/host-gimli";
import {DataId,FuncId,SectionId,RelocationKind} from "../output/rustc_codegen_cranelift/src/debuginfo/object.api";
import {address_for_func,address_for_data,emit,WriterRelocate,DebugRelocName} from "../output/rustc_codegen_cranelift/src/debuginfo/emit";

const root=resolve(import.meta.dir,".."),id="rustc_codegen_cranelift/src/debuginfo/emit",compiler=join(root,"compiler");
const output=join(root,"output"),file=join(compiler,id+".rs"),target=join(output,id+".ts");
const read=(f:string)=>readFileSync(f,"utf8");

async function dependencies(dir:string,changed=false){
    const deps=[...await symbolDeps(dir),...await relocationDeps(dir)];
    const jit=join(dir,"cranelift-jit");
    await Bun.write(join(jit,"Cargo.toml"),'[package]\nname="cranelift-jit"\nversion="0.138.0"\nedition="2021"');
    await Bun.write(join(jit,"src/lib.rs"),'pub struct JITModule;impl JITModule{pub fn get_address(&self,name:&ModuleRelocTarget)->*const u8{unimplemented!()}}');
    const g=join(dir,"gimli/src");
    const ids=read(join(g,"lib.rs"));
    await gimliDep(dir);
    appendFileSync(join(g,"lib.rs"),ids);
    appendFileSync(join(g,"endianity.rs"),"pub enum RunTimeEndian{Little,Big,}");
    appendFileSync(join(g,"constants.rs"),"pub enum DwAt{DW_AT_ranges=0x55,}");
    appendFileSync(join(g,"write/writer.rs"),"impl W{fn write_address(&mut self,address:Address,size:u8)->Result<()>{unimplemented!()}fn write_offset(&mut self,val:usize,_section:SectionId,size:u8)->Result<()>{unimplemented!()}fn write_offset_at(&mut self,offset:usize,val:usize,_section:SectionId,size:u8,)->Result<()>{unimplemented!()}fn write_udata_at(&mut self,offset:usize,val:u64,size:u8)->Result<()>{unimplemented!()}fn write_udata(&mut self,val:u64,size:u8)->Result<()>{unimplemented!()}}");
    const order="debug_abbrev debug_str debug_line_str debug_line debug_ranges debug_rnglists debug_loc debug_loclists debug_info debug_frame eh_frame"
        .split(" ").map(n=>"f!(self."+n+")?;").join("");
    appendFileSync(join(g,"write/mod.rs"),`
        pub struct DwarfUnit{pub unit:Unit,}
        impl DwarfUnit{pub fn write<W:Writer>(&mut self,sections:&mut Sections<W>)->Result<()>{unimplemented!()}}
        pub struct RangeList(pub Vec<Range>);
        impl RangeListTable{pub fn add(&mut self,range_list:RangeList)->RangeListId{unimplemented!()}}
        pub enum AttributeValue{RangeListRef(RangeListId)}
        pub struct Unit{pub ranges:RangeListTable,}
        impl Unit{
            pub fn root(&self)->UnitEntryId{unimplemented!()}
            pub fn get_mut(&mut self,id:UnitEntryId)->&mut DebuggingInformationEntry{unimplemented!()}
        }
        impl DebuggingInformationEntry{pub fn set(&mut self,name:constants::DwAt,value:AttributeValue){}}
        pub struct EndianVec<Endian>;
        impl<Endian> EndianVec<Endian>{
            pub fn new(endian:Endian)->EndianVec<Endian>{unimplemented!()}
            pub fn slice(&self)->&[u8]{unimplemented!()}
            pub fn into_vec(self)->Vec<u8>{unimplemented!()}
            pub fn take(&mut self)->Vec<u8>{unimplemented!()}
            fn write_at(&mut self,offset:usize,bytes:&[u8])->Result<()>{unimplemented!()}
        }
        pub struct Sections<W>;
        impl<W> Sections<W>{
            pub fn new(section:W)->Self{unimplemented!()}
            pub fn for_each(){${order}}
            pub fn for_each_mut(){${changed?"":order}}
        }
    `);
    return [...deps,jit];
}

test("check both targets, all overrides, section order and the two namespaces",async()=>{
    const dir=mkdtempSync(join(tmpdir(),"rc2ts-debug-"));
    try{
        const {targets}=sourceOptions(["--compiler-targets"]);
        for(const [arch,changed] of [["arm64",false],["x64",false],["arm64",true]] as const){
            const db=moduleIndex(compiler,output,hostCfg(arch),await deriveRegistration(dir),"../rust/library",await dependencies(dir,changed),undefined,undefined,new Map(),targets);
            const resolver=db.resolver(file,target,dep=>read(db.target(dep)),true);
            const gen=(src:string)=>translate(src,target,resolver),src=read(file);
            if(changed){expect(()=>gen(src)).toThrow("debug_abbrev");continue;}
            const code=gen(src);
            expect(read(target)).toEndWith(code);
            expect(similarity(src,code)).toBeGreaterThanOrEqual(.6);
            for(const line of src.match(/\/\/[^\n]+/g)??[])expect(code).toContain(line);
            expect(gen(src.replaceAll("address_for_func","function_address"))).toContain("export function function_address(");
            for(const [a,b] of [["<< 31","<< 28"],["offset.wrapping_sub(val)","val.wrapping_sub(offset)"],
                ["reloc, true","reloc, false"],["DataId::from_u32","FuncId::from_u32"],["DW_EH_PE_sdata8","DW_EH_PE_sdata4"]]){
                expect(()=>gen(src.replace(a,b))).toThrow();
            }
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},210_000);

function failure(f:()=>void){
    try{f();}catch(err){return err;}
    throw Error("writer should have failed");
}

test("actual section publication precedes relocations, invalid input unwinds in order",()=>{
    const ctx=new Context(),product=new Product();
    emit(ctx,product);
    expect(ctx.dwarf.history).toEqual([1,19,0x55,13,4]);
    expect(product.names.map(n=>new TextDecoder().decode(n))).toEqual([".debug_str",".debug_info"]);
    expect(product.sections.map(s=>s.data.length)).toEqual([2,16]);
    expect(product.writes.map(r=>[r.offset,r.symbol.symbol,r.addend,r.flags.Generic.kind,r.flags.Generic.size])).toEqual([
        [0n,21n,1n,RelocationKind.Absolute,32],
        [4n,212n,0n,RelocationKind.Absolute,64],
        [12n,105n,0n,RelocationKind.Relative,32],
    ]);
    const panic=Error("upstream write failure"),bad=new Context(),empty=new Product();
    bad.dwarf.unwrap=()=>{throw panic;};
    expect(failure(()=>emit(bad,empty))).toBe(panic);
    expect(empty.writes).toHaveLength(0);
    expect(empty.names).toHaveLength(0);
});

test("typed symbol IDs, signed addresses, reversed PC-relative subtraction and bounds",()=>{
    for(const little of [true,false]){
        const writer=WriterRelocate.new(little);
        expect(writer.endian()).toBe(little);
        writer.write_address({Constant:0x1234n},2);
        writer.write_eh_pointer({Constant:9n},new gimli.DwEhPe(0x1b),8);
        writer.write_eh_pointer({Constant:0x4567n},new gimli.DwEhPe(0),2);
        const d=new DataView(writer.writer.slice().buffer);
        expect(d.getUint16(0,little)).toBe(0x1234);
        expect(d.getInt32(2,little)).toBe(-7);
        expect(d.getUint16(6,little)).toBe(0x4567);
        writer.write_offset_at(2,0xffff_ffff_ffff_ffffn,SectionId.DebugInfo,4);
        expect(writer.relocs).toEqual([{offset:2,size:4,name:{tag:DebugRelocName.Section,id:SectionId.DebugInfo},addend:-1n,kind:RelocationKind.Absolute}]);
        expect(d.getUint32(2,little)).toBe(0);
        expect(()=>writer.relocate_for_jit(new Module())).toThrow("unreachable");
        const symbol=address_for_data(DataId.from_u32(0x7fff_ffff));
        expect(symbol).toEqual({Symbol:{symbol:0xffff_ffffn,addend:0n}});
        expect(()=>address_for_func(FuncId.from_u32(0x8000_0000))).toThrow();
        const w=WriterRelocate.new(little);
        w.write_eh_pointer({Symbol:{symbol:3n,addend:-5n}},new gimli.DwEhPe(0x1c),4);
        w.write_eh_pointer(symbol,new gimli.DwEhPe(0),4);
        w.write_address({Symbol:{symbol:4n,addend:0n}},8);
        expect(w.relocs.map(r=>r.size)).toEqual([8,4,8]);
        const bytes=w.relocate_for_jit({get_address(name){
            return name.User.index===4?0xffff_ffff_ffff_ffffn:BigInt(name.User.index)+16n;
        }});
        const a=new DataView(bytes.buffer);
        expect(a.getBigUint64(0,little)).toBe(14n);
        expect(a.getUint32(8,little)).toBe(0x8000_000f);
        expect(a.getBigUint64(12,little)).toBe(0xffff_ffff_ffff_ffffn);
    }
});

test("error conversion occurs only at unwrap and never swallows a JIT trap",()=>{
    const w=WriterRelocate.new(true);
    for(const [f,name] of [
        [()=>w.write_address({Constant:256n},1),"ValueTooLarge"],
        [()=>w.write_at(1,new Uint8Array()),"OffsetOutOfBounds"],
        [()=>w.write_at(0,new Uint8Array(1)),"LengthOutOfBounds"],
        [()=>w.write_eh_pointer({Constant:1n},new gimli.DwEhPe(0x30),8),"UnsupportedPointerEncoding(48)"],
        [()=>w.write_eh_pointer(address_for_data(DataId.from_u32(2)),new gimli.DwEhPe(0x12),4),"UnsupportedPointerEncoding(18)"],
    ] as const){
        const error=failure(f);
        expect(error instanceof WriterError&&error.message).toBe(name);
    }
    w.write_address(address_for_func(FuncId.from_u32(1)),1);
    const panic=failure(()=>w.relocate_for_jit(new Module()));
    expect(panic instanceof Error&&panic.cause instanceof WriterError&&panic.cause.message).toBe("ValueTooLarge");
    const trap=Error("JIT trap");
    w.write_address(address_for_func(FuncId.from_u32(1)),8);
    expect(failure(()=>w.relocate_for_jit({get_address(){throw trap;}}))).toBe(trap);
});

test("debug sections through object writer and JIT in Bun and Native",()=>{
    const dir=mkdtempSync(join(tmpdir(),"rc2ts-emit-"));
    try{
        for(const f of [target,target.replace(/\.ts$/,".api.ts")]){
            const {causes,log}=auditProbe(dir,f);
            expect(causes,log).toBe(0);
        }
        const entry=join(import.meta.dir,"debug-writer-aot.ts");
        const {probe,causes,log}=buildProbe(dir,entry);
        expect(causes,log).toBe(0);
        expect(runException()).toBe("255,3,13,1,4,4,1,64,1,1,0,0,0,0,0,0");
        expect(runDebug()).toBe("1,19,85,13,4 reloc1,func12,base212,reloc1,data5,base105,reloc1 3 0,0,2,10,0,0,1,8,0,0,0,1");
        for(const cmd of [[process.execPath,entry],[probe]]){
            const result=Bun.spawnSync(cmd,{cwd:dir});
            expect(result.exitCode,result.stderr.toString()).toBe(0);
            expect(result.stdout.toString().trim()).toBe(runDebug()+" "+runException());
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},160_000);
