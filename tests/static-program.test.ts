import {expect,test} from "bun:test";
import {mkdtempSync,rmSync,readFileSync} from "node:fs";
import {join,resolve} from "node:path";
import {tmpdir} from "node:os";
import {translationIndex} from "../src/main";
import {hostCfg} from "../src/rust";
import {sourceOptions} from "../src/source-options";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {i32,wrapping,naked_asm} from "../src/host-static";
import {buildProbe} from "./native-audit";
import {probe} from "./static-program-aot";

const root=resolve(import.meta.dir,".."),compiler=join(root,"compiler");
const base="rustc_codegen_gcc/tests/run/";
const read=(file:string)=>readFileSync(file,"utf8");
const names=["same_symbol_statics","verbatim_symbol_names"];

test("resolve local statics and function symbols on both ELF targets",async()=>{
    const dir=mkdtempSync(join(tmpdir(),"rc2ts-symbols-"));
    try{
        const opts=sourceOptions(["--compiler-targets","--library=../rust/library"]);
        for(const arch of ["arm64","x64"]){
            const out=join(dir,arch);
            const index=translationIndex(compiler,out,hostCfg(arch,"linux"),opts),files=new Map<string,string>();
            for(const name of names){
                const file=join(compiler,base+name+".rs"),source=read(file);
                const target=index.target(file),resolver=index.resolver(file,target,()=>undefined,true);
                const gen=(src:string)=>translate(src,target,resolver),ts=gen(source);
                expect(read(join(root,"output",base+name+".ts"))).toEndWith(ts);
                expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
                expect(ts.replace(/\/\/[^\n]*/g,"")).not.toContain("\\u{1}");
                files.set(file,ts);await Bun.write(target,ts);
                if(source.includes("global_asm!")){
                    expect(gen(source.replaceAll("verbatim_asm_alias","other_export"))).toContain("export const other_export");
                    for(const [a,b] of [[".globl",".weak"],[".set",".equ"],['"ret"','"nop"'],["sym verbatim_function_definition","sym plain_static"],["verbatim_asm_alias, {}","mismatch, {}"],["fn verbatim_function() -> i32;","fn verbatim_function();"]]){
                        expect(()=>gen(source.replace(a,b))).toThrow();
                    }
                }else{
                    expect(gen(source.replaceAll("counter","state"))).toContain("const COUNTER=state;");
                    for(const [a,b] of [["static mut COUNTER","static COUNTER"],["value + 1","value + 2147483648"],["extern_weak","weak"],
                        ['"counter"','"undefined_symbol"'],["unsafe {","{"],["std::hint::black_box","other::black_box"]]){
                        expect(()=>gen(source.replace(a,b))).toThrow();
                    }
                }
            }
            await index.writePaths(files);
            for(const file of files.keys()){
                const p=Bun.spawnSync([process.execPath,index.target(file)],{cwd:out});
                expect(p.exitCode,p.stderr.toString()).toBe(0);
            }
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},180_000);

test("static symbols retain identity and direct entry points run all assertions",()=>{
    expect(probe()).toBe("1,2,2,3,3,4");
    expect(()=>i32(2147483648)).toThrow();
    expect(wrapping(2147483648)).toBe(-2147483648);
    expect(()=>Reflect.apply(naked_asm,null,["nop"])).toThrow();
    const dir=mkdtempSync(join(tmpdir(),"rc2ts-linked-"));
    try{
        for(const name of [...names,"probe"]){
            const entry=name==="probe"?join(import.meta.dir,"static-program-aot.ts"):join(root,"output",base+name+".ts");
            const {causes,log,probe:binary}=buildProbe(dir,entry);
            expect(causes,log).toBe(0);
            for(const cmd of [[process.execPath,entry],[binary]]){
                const p=Bun.spawnSync(cmd,{cwd:dir});
                expect(p.exitCode,p.stderr.toString()).toBe(0);
                expect(p.stdout.toString().trim()).toBe(name==="probe"?probe():"");
            }
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},150_000);
