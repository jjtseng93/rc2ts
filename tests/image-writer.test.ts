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
import {imageDeps} from "./image-fixture";
import {Backend,define,runImage} from "./image-writer-aot";
import {registered,copy_from_slice,add_u32} from "../src/host-image";
import {FuncId,DataId} from "../output/rustc_codegen_cranelift/src/debuginfo/object.api";
import {ControlPlane} from "../output/rustc_codegen_cranelift/src/unwind_module.api";
import {UnwindModule} from "../output/rustc_codegen_cranelift/src/unwind_module";

const root=resolve(import.meta.dir,".."),id="rustc_codegen_cranelift/src/unwind_module",compiler=join(root,"compiler");
const output=join(root,"output"),file=join(compiler,id+".rs"),target=join(output,id+".ts");
const read=(f:string)=>readFileSync(f,"utf8");

test("JIT module, pass-through signatures, ELF ABI and section indexes",async()=>{
    const dir=mkdtempSync(join(tmpdir(),"rc2ts-image-"));
    try{
        const {targets}=sourceOptions(["--compiler-targets"]);
        for(const [arch,changed] of [["arm64",false],["x64",false],["x64",true]] as const){
            const db=moduleIndex(compiler,output,hostCfg(arch,"linux"),await deriveRegistration(dir),"../rust/library",await imageDeps(dir,changed),undefined,undefined,new Map(),targets);
            const resolver=db.resolver(file,target,dep=>read(db.target(dep)),true);
            const gen=(src:string)=>translate(src,target,resolver),src=read(file);
            if(changed){expect(()=>gen(src)).toThrow("write_symtab_section_header");continue;}
            const code=gen(src);
            expect(read(target)).toEndWith(code);
            expect(similarity(src,code)).toBeGreaterThanOrEqual(.6);
            expect(gen(src.replaceAll("UnwindModule","DebugModule"))).toContain("export class DebugModule");
            expect(gen(src.replaceAll("writable","mutable_flag"))).toContain("mutable_flag:bool");
            for(const [a,b] of [["EM_X86_64,","EM_386,"],["name, linkage, writable, tls","name, linkage, tls, writable"],
                ["mem::forget","mem::drop"],["self.module.isa()","self.module.target_config()"],["text_section_index.0 + i","text_section_index.0 - i"],
                ["STT_FUNC","STT_OBJECT"],["self.module.define_data(data_id, data)?","self.module.define_data(data_id, data)"]]){
                expect(()=>gen(src.replace(a,b))).toThrow();
            }
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},210_000);

test("forward all calls and retain the precise debug symbol image on success",()=>{
    const backend=new Backend();
    const wrapped=define(backend,true);
    expect(wrapped.isa()).toBe(backend);
    expect(wrapped.target_config()).toBe(backend);
    expect(wrapped.declarations()).toBe(backend);
    expect(wrapped.get_name("D")).toEqual({Data:DataId.from_u32(9)});
    expect(wrapped.get_name("unknown")).toBeNull();
    expect(wrapped.finalize_definitions(backend)).toBe(backend);
    expect(backend.order).toEqual(["function","finalize","frame","image"]);
    expect(registered(backend.image)).toBe(true);
    expect(backend.image.names.map(b=>Buffer.from(b).toString())).toEqual(["func🦀39","資料41"]);
    expect(backend.image.sectionNames.map(b=>Buffer.from(b).toString())).toEqual([".text"]);
    expect(backend.image.log).toEqual(["header3,1,2,62","programs0","null","symbol","symbol","strings","text","shstrtab","empty","section","section","str","sym3","shstr","headers0"]);
    expect(backend.image.symbols).toEqual([
        {st_name:1,section:1,st_info:2,st_other:0,st_shndx:0,st_value:0x20000000000027n,st_size:73n},
        {st_name:2,section:2,st_info:1,st_other:0,st_shndx:0,st_value:0xff00000000000029n,st_size:0x20000000000001n},
    ]);
    expect(backend.image.sections.map(s=>[s.sh_name,s.sh_type,s.sh_flags,s.sh_addr,s.sh_size,s.sh_addralign]))
        .toEqual([[9,8,6,0x20000000000027n,73n,1n],[9,8,6,0xff00000000000029n,0x20000000000001n,1n]]);
    expect(backend.captured).toBe(backend.image.bytes);
    expect(backend.captured.bytes().data.join()).toBe("127,69,76,70,42");
});

test("ModuleResult failure preserves the error, skips the unwind and debug lists",()=>{
    const b=new Backend(),c=new Backend();
    const w=UnwindModule.new(b,"personality",false,true,b);
    b.fail=true;
    const f=FuncId.from_u32(6);
    expect(w.define_function_with_control_plane(f,b.context(),new ControlPlane()).is_err()).toBe(true);
    expect(w.define_data(DataId.from_u32(2),b.DataDescription.new()).is_err()).toBe(true);
    expect(()=>w.define_function_bytes(f,1n,new Uint8Array(),[])).toThrow("not implemented");
    expect(b.fde).toBeNull();
    b.fail=false;
    w.finalize_definitions(b);
    expect(b.image.symbols).toHaveLength(0);
    expect(b.order).toEqual(["function","finalize","image"]);
    define(c,false).finalize_definitions(c);
    expect(c.order).toEqual(["function","finalize","frame"]);
    expect(registered(c.image)).toBe(false);
});

test("failures abort before GDB registration, including incorrect section indexes",()=>{
    for(const stage of ["module","frame","symbol","index","header"]){
        const b=new Backend(),w=define(b,true);
        const fail=():never=>{throw Error(stage);};
        if(stage==="module")b.finalize_definitions=fail;
        if(stage==="frame")b.__register_frame=fail;
        if(stage==="symbol")b.image.write_symbol=fail;
        if(stage==="index")b.image.bias=1;
        if(stage==="header")b.image.write_headers_to=fail;
        expect(()=>w.finalize_definitions(b)).toThrow(stage);
        expect(registered(b.image)).toBe(false);
    }
    expect(()=>add_u32(1,0xffffffff,true)).toThrow();
    expect(add_u32(1,0xffffffff,false)).toBe(0);
    const a=new Backend(),b=new Backend();
    b.image.bytes.set_len(0n);
    const c=define(a,true);
    c.finalize_definitions(a);
    expect(()=>copy_from_slice(b.image.bytes,a.captured)).toThrow();
});

test("module and image registration through object, JIT, frame and image APIs",()=>{
    const dir=mkdtempSync(join(tmpdir(),"rc2ts-image-probe-"));
    try{
        for(const path of [target,target.replace(/\.ts$/,".api.ts")]){
            const {causes,log}=auditProbe(dir,path);
            expect(causes,log).toBe(0);
        }
        const entry=join(import.meta.dir,"image-writer-aot.ts");
        const {probe,causes,log}=buildProbe(dir,entry);
        expect(causes,log).toBe(0);
        expect(runImage()).toBe("true,function/finalize/frame/image,2,2,2,true,127-69-76-70-42,1");
        for(const cmd of [[process.execPath,entry],[probe]]){
            const p=Bun.spawnSync(cmd,{cwd:dir});
            expect(p.exitCode,p.stderr.toString()).toBe(0);
            expect(p.stdout.toString().trim()).toBe(runImage());
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},180_000);
