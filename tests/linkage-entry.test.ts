import {expect,test} from "bun:test";
import {mkdtempSync,rmSync,readFileSync} from "node:fs";
import {join,resolve} from "node:path";
import {tmpdir} from "node:os";
import {translationIndex} from "../src/main";
import {hostCfg} from "../src/rust";
import {sourceOptions} from "../src/source-options";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {buildProbe} from "./native-audit";
import {Pointers,Values,Calls,bytes,runLinks} from "./linkage-aot";
import {link as pointers} from "../output/rustc_codegen_gcc/tests/run/import_linkage";
import {link as data} from "../output/rustc_codegen_gcc/tests/run/static_linkage";
import {link as funcs,C as Functions} from "../output/rustc_codegen_gcc/tests/run/weak_function_linkage";

const root=resolve(import.meta.dir,".."),compiler=join(root,"compiler");
const base="rustc_codegen_gcc/tests/run/";
const read=(file:string)=>readFileSync(file,"utf8");
const names=["import_linkage","static_linkage","weak_function_linkage"];

test("C linkage imports and defaults on both ELF targets",async()=>{
    const dir=mkdtempSync(join(tmpdir(),"rc2ts-linkage-"));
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
                files.set(file,ts);await Bun.write(target,ts);
                expect(gen(source.replaceAll("weak_","fallback_").replaceAll('"fallback_odr"','"weak_odr"'))).toContain("fallback_");
                for(const [a,b] of [['linkage = "weak"','linkage = "invalid"'],["use mini_core::*;",""],["#[no_mangle]",""],
                    ["*const i32","*mut i32"],["fn c_read_all() -> i32;","fn c_read_all() -> u32;"],
                    ["c_call_all() };","other() };"],["return 2;","return 2147483648;"]]){
                    if(source.includes(a))expect(()=>gen(source.replace(a,b))).toThrow();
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

test("typed providers agree with the C translation units and propagate overrides",()=>{
    const inputs=[new Pointers(),new Values(),new Calls()];
    for(const [i,name] of names.entries()){
        const source=read(join(compiler,base,"../c",name+".c")),provider=inputs[i];
        const defs=[...source.matchAll(/int32_t (\w+)(?: = |\(void\)\s*\{\s*return )(\d+);/g)];
        expect(defs.length).toBe([6,5,6][i]);
        for(const [,symbol,value] of defs){
            const v=Reflect.get(provider,symbol);
            expect(Buffer.isBuffer(v)?v.readInt32LE(0):typeof v==="function"?v():v).toBe(Number(value));
        }
        const checks=[...source.matchAll(/if \((\w+)(\(\))? != (\d+)\)\s*return (\d+);/g)];
        expect(checks.length).toBe(i?4:0);
        for(const [,symbol,fn,value,exit] of checks){
            const override=Number(value)+1;
            if(fn){
                const c=new Calls();Reflect.set(c,symbol,()=>override);
                expect(funcs(c)(0,[])).toBe(Number(exit));
            }else{
                const c=new Values();Reflect.set(c,symbol,override);
                expect(data(c)(0,[])).toBe(Number(exit));
            }
        }
    }
    const p=new Pointers(),s=new Values();
    expect(pointers({...p,undefined_value:bytes(0)})(0,[])).toBe(10);
    expect(()=>pointers({...p,weak_value:Buffer.alloc(3)})(0,[])).toThrow("truncated");
    expect(()=>pointers({...p,extern_weak_value:undefined})(0,[])).toThrow("unresolved");
    Reflect.deleteProperty(p,"linkonce_value");
    expect(()=>pointers(p)(0,[])).toThrow("unresolved");
    Reflect.set(s,"c_read_all",null);
    expect(()=>data(s)).toThrow("missing C symbol");
    class Failure extends Calls{override c_call_all():never{throw Error("callback failed");}}
    expect(()=>funcs(new Failure())(0,[])).toThrow("callback failed");
    class Defaults extends Functions{c_call_all(){return 0;}}
    expect(funcs(new Defaults())(0,[])).toBe(1);
    if(false){
        // @ts-expect-error Mandatory imported address missing.
        pointers({weak_value:bytes(5)});
        // @ts-expect-error A provider must implement the foreign callback.
        class Missing extends Functions{}
    }
});

test("linked entry callers run in JIT and Native",()=>{
    expect(runLinks()).toBe("0,0,0,6,6");
    const dir=mkdtempSync(join(tmpdir(),"rc2ts-linked-"));
    try{
        for(const name of [...names,"probe"]){
            const entry=name==="probe"?join(import.meta.dir,"linkage-aot.ts"):join(root,"output",base+name+".ts");
            const {causes,log,probe:binary}=buildProbe(dir,entry);
            expect(causes,log).toBe(0);
            for(const cmd of [[process.execPath,entry],[binary]]){
                const p=Bun.spawnSync(cmd,{cwd:dir});
                expect(p.exitCode,p.stderr.toString()).toBe(0);
                expect(p.stdout.toString().trim()).toBe(name==="probe"?runLinks():"");
            }
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},150_000);
