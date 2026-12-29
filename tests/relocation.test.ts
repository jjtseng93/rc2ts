import {test,expect} from "bun:test";
import {mkdtempSync,rmSync,readFileSync} from "node:fs";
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
import {Product,run} from "./relocation-aot";
import {WriteDebugInfo as Writer} from "../output/rustc_codegen_cranelift/src/debuginfo/object";
import {
    object,BinaryFormat,SectionKind,SectionId,FxHashMap,RelocationEncoding,RelocationKind,
    DebugRelocName,type DebugReloc,section_name
} from "../output/rustc_codegen_cranelift/src/debuginfo/object.api";
import {IntegerOps} from "../src/host-relocation";

const root=resolve(import.meta.dir,".."),id="rustc_codegen_cranelift/src/debuginfo/object",compiler=join(root,"compiler");
const output=join(root,"output"),file=join(compiler,id+".rs"),target=join(output,id+".ts");
const read=(f:string)=>readFileSync(f,"utf8");
test("both targets preserve the trait, checked symbol namespace and relocation fields",async()=>{
    const dir=mkdtempSync(join(tmpdir(),"rc2ts-object-"));
    try{
        const symbols=await symbolDeps(dir);
        const {targets}=sourceOptions(["--compiler-targets"]);
        for(const [arch,changed] of [["arm64",false],["x64",false],["arm64",true]] as const){
            const deps=[...symbols,...await relocationDeps(dir,changed)];
            const db=moduleIndex(compiler,output,hostCfg(arch),await deriveRegistration(dir),"../rust/library",deps,undefined,undefined,new Map(),targets);
            const resolver=db.resolver(file,target,dep=>read(db.target(dep)),true);
            const gen=(src:string)=>translate(src,target,resolver),src=read(file);
            if(changed){expect(()=>gen(src)).toThrow("set_data");continue;}
            const code=gen(src);
            expect(read(target)).toEndWith(code);
            expect(similarity(src,code)).toBeGreaterThanOrEqual(.6);
            for(const line of src.match(/\/\/[^\n]+/g)??[])expect(code).toContain(line);
            const renamed=gen(src.replaceAll("add_debug_section","節區").replace('"__"','"貓🐈"').replace("align = 8","align = 16"));
            expect(renamed).toContain("節區(");
            expect(renamed).toContain('join("貓🐈")');
            expect(renamed).toContain("align=16n");
            for(const [k,v] of [["1 << 31","1 << 30"],["symbol_offset).unwrap() +","symbol_offset).unwrap() -"],
                ["SectionId::DebugStr","SectionId::Bad"],["FuncId::from_u32","DataId::from_u32"]]){
                expect(src).toContain(k);
                expect(()=>gen(src.replace(k,v))).toThrow();
            }
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},180_000);

test("Mach-O names, read-only debug strings, alignment and data",()=>{
    const p=new Product(),data=new Uint8Array([7,8,9]);
    for(const fmt of [BinaryFormat.Elf,BinaryFormat.MachO]){
        p.fmt=fmt;
        for(const id of [SectionId.DebugStr,SectionId.DebugLineStr,SectionId.DebugInfo,SectionId.EhFrame]){
            const [section,symbol]=Writer.add_debug_section(p,id,data);
            const i=Number(section.section);
            expect(symbol).toBe(p.symbols[i]);
            expect(p.sections[i].data).toEqual(data);
            expect(p.sections[i].align).toBe(id===SectionId.EhFrame?8n:1n);
            const name=section_name(id);
            const macho=fmt===BinaryFormat.MachO&&id!==SectionId.EhFrame;
            expect(Buffer.from(p.names[i]).toString()).toBe(macho?name.replace(".","__"):name);
            if(id!==SectionId.EhFrame)expect(p.kinds[i]).toBe(id===SectionId.DebugInfo?SectionKind.Debug:SectionKind.DebugString);
        }
    }
});

test("section/symbol relocations, 64-bit addends, rejection and overflow",()=>{
    const p=new Product(),from=Writer.add_debug_section(p,SectionId.DebugInfo,new Uint8Array(16));
    const map=new FxHashMap<SectionId,typeof from>();
    const r:DebugReloc={offset:0xffff_ffff,size:4,kind:RelocationKind.Relative,addend:-12n,
        name:{tag:DebugRelocName.Section,id:SectionId.DebugInfo}};
    const apply=(flag=true)=>Writer.add_debug_reloc(p,map,from,r,flag);
    expect(()=>apply()).toThrow("missing section");
    map.insert(SectionId.DebugInfo,from);
    apply();
    expect(p.writes[0]).toEqual({offset:0xffff_ffffn,symbol:from[1],addend:-12n,
        flags:{Generic:{kind:r.kind,encoding:RelocationEncoding.Generic,size:32}}});
    r.name={tag:DebugRelocName.Symbol,id:0xffff_ffffn};
    apply();
    expect(p.writes[1].symbol.symbol).toBe(100n+0x7fff_ffffn);
    r.name={tag:DebugRelocName.Symbol,id:0x7fff_ffffn};
    p.relative=[from[1],1n<<61n];
    apply(false);
    expect(p.writes[2].symbol.symbol).toBe(200n+0x7fff_ffffn);
    apply();
    expect(p.writes[3].symbol).toBe(from[1]);
    expect(p.writes[3].addend).toBe((1n<<61n)-12n);
    p.relative=[from[1],1n<<63n];
    expect(()=>apply()).toThrow("u64 does not fit i64");
    p.relative=[from[1],0x7fff_ffff_ffff_ffffn];
    r.addend=1n;
    expect(()=>apply()).toThrow("addition overflow");
    r.size=32;
    expect(()=>apply()).toThrow("multiplication overflow");
    r.size=1;
    r.name.id=1n<<32n;
    expect(()=>apply()).toThrow("usize does not fit u32");
    expect(p.writes.length).toBe(4);
    p.reject=true;r.name.id=1n;
    expect(()=>apply(false)).toThrow("rejected relocation");
    const wrapping=new IntegerOps(false);
    expect(wrapping.mul(32,8)).toBe(0);
    expect(wrapping.add(0x7fff_ffff_ffff_ffffn,1n)).toBe(-(1n<<63n));
});

test("ELF and Mach-O in one JIT and Native writer",()=>{
    const dir=mkdtempSync(join(tmpdir(),"rc2ts-write-"));
    try{
        for(const f of [target,join(output,id+".api.ts")]){
            const {causes,log}=auditProbe(dir,f);
            expect(causes,log).toBe(0);
        }
        const entry=join(import.meta.dir,"relocation-aot.ts");
        const {probe,causes,log}=buildProbe(dir,entry);
        expect(causes,log).toBe(0);
        expect(run()).toBe(Buffer.from(".debug_info").join()+" "+Buffer.from("__debug_str").join()+
            " reloc0,func13,reloc0,data5,base105,reloc0 7");
        for(const cmd of [[process.execPath,entry],[probe]]){
            const result=Bun.spawnSync(cmd,{cwd:dir});
            expect(result.exitCode,result.stderr.toString()).toBe(0);
            expect(result.stdout.toString().trim()).toBe(run());
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},160_000);
