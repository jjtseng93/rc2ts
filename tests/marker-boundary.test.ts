import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {Display,FatalError,FatalErrorMarker,catch_fatal_errors as attempt} from "../output/rustc_span/src/fatal_error";
import {FatalErrorMarker as original} from "../output/rustc_data_structures/src/lib.FatalErrorMarker.api";
import {Err,unwind} from "../src/compat";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";
import {verifyPass} from "./patch-pass-fixture";
import {checks} from "./marker-boundary-aot";

test("unit errors bind their own public marker across methods and independent catch functions",async()=>{
    await verifyPass({file:"rustc_span/src/fatal_error.rs"},(source,gen)=>{
        const first=source.indexOf("pub fn catch_fatal_errors");
        const second=source.slice(first).replace("catch_fatal_errors","攔截").replaceAll("value","內容");
        const changed="use std::panic;\n"+source.replace("use std::panic;","")
            .replace("fn raise","fn 中止").replace('"fatal error"','"致命🦀 @marker"')+"\n"+second;
        const out=gen(changed);
        expect(out).toContain("中止=():never");
        expect(out).toContain('std.write(f,"致命🦀 @marker")');
        expect(out).toContain("function 攔截<R>");
        expect(out).toContain("if(內容.is(FatalErrorMarker))");
        expect(out).toContain("panic.resume_unwind(內容)");
        const display=source.indexOf("impl std::fmt"),impl=source.indexOf("impl FatalError {");
        const error=source.indexOf("impl std::error");
        const moved=gen(source.slice(0,impl)+source.slice(display,error)+source.slice(impl,display)+source.slice(error));
        expect(moved.indexOf("const Display")).toBeLessThan(moved.indexOf("class FatalError"));
        const minimal=gen(source.slice(0,display)+source.slice(first));
        expect(minimal).not.toContain("const Display");
        expect(minimal).not.toContain("const Error");
        expect(minimal).toContain("class FatalError");
        for(const [before,after] of [
            ["use std::panic","use other::panic"],["rustc_data_structures::","foreign::"],
            ["!Send","Send"],["impl !Send for FatalError {}",""],["!Send","!Sync"],
            ["Box::new(FatalErrorMarker)","Box::new(FatalError)"],["std::panic::resume_unwind","std::panic::panic_any"],
            ["fn raise(self)","fn raise(&self)"],["fn raise(self)","fn constructor(self)"],["write!(f,","write!(g,"],['"fatal error"','"fatal {}"'],
            ["std::error::Error","other::error::Error"],["FnOnce()","FnMut()"],
            ["Result<R, FatalError>","Result<FatalError, R>"],["AssertUnwindSafe(f)","AssertUnwindSafe(g)"],
            [".map_err(",".map("],["is::<FatalErrorMarker>","is::<FatalError>"],
            ["resume_unwind(value)","resume_unwind(other)"],["resume_unwind(value);","FatalError"],
        ]){
            expect(source).toContain(before);
            expect(()=>gen(source.replace(before,after)),before).toThrow();
        }
        expect(()=>gen(source+"\n"+source.slice(first))).toThrow();
    },resolve(import.meta.dir,"../../rust/library"));
},120_000);

test("only the exported sentinel converts a panic into the local error",()=>{
    expect(original).toBe(FatalErrorMarker);
    expect(checks()).toBe("fatal error");
    expect(()=>structuredClone(new FatalError())).toThrow();
    const outer=attempt(()=>attempt(()=>new FatalError().raise()));
    expect(outer).toEqual({ok:true,value:{ok:false,error:expect.any(FatalError)}});
    const failure=Err(Error("writer"));
    expect(Display.fmt(new FatalError(),{write_str:()=>failure})).toBe(failure);
    for(const value of [new FatalError(),{},structuredClone(original),false,0,NaN,Symbol("外部")]){
        let caught=false;
        try{attempt(()=>unwind.resume_unwind(value))}catch(actual){
            caught=true;
            expect(Object.is(actual,value)).toBeTrue();
        }
        expect(caught).toBeTrue();
    }
    let calls=0;
    const ok=unwind.catch_unwind(()=>undefined).map_err(()=>{calls++});
    expect(ok).toEqual({ok:true,value:undefined});
    const err=unwind.catch_unwind(()=>{throw original});
    expect(err.map_err(v=>{calls++;return v.is(original)})).toEqual({ok:false,error:true});
    expect(calls).toBe(1);
    expect(err.unwrap_err()).toBe(original);
    expect(()=>err.map_err(()=>{throw Error("callback")})).toThrow("callback");
});

test("panic marker, primitive, object and nested results share a native consumer",()=>{
    const dir=mkdtempSync(join(tmpdir(),"unit-marker-"));
    try{
        for(const mod of ["rustc_span/src/fatal_error","rustc_data_structures/src/lib.FatalErrorMarker.api"]){
            const {causes,log}=auditProbe(dir,"output/"+mod+".ts");
            if(causes)throw Error(log);
        }
        const path="tests/marker-boundary-aot.ts";
        const {probe,causes,log}=buildProbe(dir,path);
        if(causes)throw Error(log);
        for(const cmd of [[process.execPath,path],[probe]]){
            const run=Bun.spawnSync(cmd,{cwd:resolve(import.meta.dir,"..")});
            if(run.exitCode)throw Error(run.stderr.toString());
            expect(run.stdout.toString()).toBe("fatal error\n");
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);

test("renamed local errors use a relocated dependency and reject non-unit markers",async()=>{
    const dir=mkdtempSync(join(tmpdir(),"panic-import-"));
    try{
        const root=join(dir,"crates"),out=join(dir,"build/ts"),file=join(root,"reader/src/lib.rs");
        const provider=join(root,"types/src/lib.rs"),library=resolve(import.meta.dir,"../../rust/library");
        const manifest=(name:string)=>'[package]\nname="'+name+'"\nversion="0.1.0"\nedition="2021"\n';
        await Bun.write(join(root,"reader/Cargo.toml"),manifest("reader")+
            '[dependencies]\nshared={package="types",path="../types"}\n');
        await Bun.write(join(root,"types/Cargo.toml"),manifest("types"));
        const source=(await Bun.file(resolve(import.meta.dir,"../compiler/rustc_span/src/fatal_error.rs")).text())
            .replaceAll("rustc_data_structures","shared").replaceAll("FatalError","ReaderError")
            .replaceAll("catch_fatal_errors","catch_read_errors").replace('"fatal error"','"讀取🦀"');
        await Bun.write(file,source);
        await Bun.write(provider,"pub struct ReaderErrorMarker;");
        for(const arch of ["arm64","x64"]){
            const idx=moduleIndex(root,out,hostCfg(arch,"linux"),undefined,library);
            const dest=idx.target(file),ts=translate(source,dest,idx.resolver(file,dest,()=>undefined,true));
            expect(ts).toContain("export class ReaderError");
            expect(ts).toContain("return new ReaderError");
            expect(ts).toContain("catch_read_errors");
            expect(ts).toContain('"讀取🦀"');
            expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
            await Bun.write(dest,ts);
            await idx.writePaths(new Map([[file,ts]]));
            const config=join(out,"tsconfig.json"),paths=(await Bun.file(config).json()).compilerOptions.paths;
            expect(resolve(out,paths["@rc2ts/panic"][0])).toBe(resolve(import.meta.dir,"../src/panic.ts"));
            const {causes,log}=auditProbe(dir,dest,config);
            expect(causes,log).toBe(0);
        }
        for(const bad of ["pub struct ReaderErrorMarker(u32);","struct ReaderErrorMarker;","pub type ReaderErrorMarker=();"]){
            await Bun.write(provider,bad);
            const idx=moduleIndex(root,out,hostCfg("arm64","linux"),undefined,library),dest=idx.target(file);
            expect(()=>translate(source,dest,idx.resolver(file,dest,()=>undefined,true)),bad).toThrow();
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);
