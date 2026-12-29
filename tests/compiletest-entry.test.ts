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

const root=resolve(import.meta.dir,".."),compiler=join(root,"compiler");
const project="rustc_codegen_gcc/build_system/asm-tester";
const file=join(compiler,project,"src/main.rs"),source=readFileSync(file,"utf8");
const output=join(root,"output",project,"src/main.ts");
const lock=join(compiler,project,"Cargo.lock");

// Only the dependency surface under test. Normal builds verify the actual
// sources in the registry selected by this crate's lock workspace.
async function fixture(dir:string,changed:boolean){
    const dep=join(dir,"compiletest_rs-0.11.2");
    await Bun.write(join(dep,"Cargo.toml"),'[package]\nname="compiletest_rs"\nversion="0.11.2"\nedition="2021"\n');
    await Bun.write(join(dep,"src/lib.rs"),"pub mod common;pub use crate::common::Config;pub fn run_tests(config:&Config){unreachable!()}");
    await Bun.write(join(dep,"src/common.rs"),`
        use std::path::PathBuf;
        pub enum Mode{Assembly}
        pub struct Config{
            pub filters:Vec<String>,pub src_base:PathBuf,pub build_base:PathBuf,
            pub target_rustcflags:Option<String>,pub llvm_filecheck:Option<PathBuf>,
            pub strict_headers:bool,pub mode:Mode,
        }
        impl Default for Config{fn default()->Config{unreachable!()}}
        impl Config{pub fn link_deps(&${changed?"":"mut "}self){unreachable!()}pub fn clean_rmeta(&self){unreachable!()}}
    `);
}
test("compiletest runner with locked dependency, method drift and parser changes",async()=>{
    const dir=mkdtempSync(join(tmpdir(),"rc2ts-assembly-"));
    try{
        for(const arch of ["arm64","x64"])for(const mode of ["valid","drift","absent"]){
            const path=join(dir,arch,mode);
            if(mode!=="absent")await fixture(path,mode==="drift");
            const opts=sourceOptions(["--compiler-targets","--library=../rust/library",
                ...(mode==="absent"?[]:["--registry="+path,"--lockfile="+lock])]);
            const index=translationIndex(compiler,join(path,"out"),hostCfg(arch,"linux"),opts);
            const target=index.target(file),resolver=index.resolver(file,target,()=>undefined,true);
            const gen=(s:string)=>translate(s,target,resolver);
            if(mode!=="valid"){expect(()=>gen(source)).toThrow();continue;}
            const ts=gen(source);
            expect(readFileSync(output,"utf8")).toEndWith(ts);
            expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
            await Bun.write(target,ts);await index.writePaths(new Map([[file,ts]]));
            expect(Bun.spawnSync([process.execPath,target]).exitCode).toBe(0);
            const renamed=gen(source.replaceAll("test_config","runner").replaceAll("--filter","--過濾😃"));
            expect(renamed).toContain('case "--過濾😃"');
            expect(renamed).toContain("runner.clean_rmeta()");
            for(const [a,b] of [["use std::path::PathBuf","use std::path::Path"],["mode =","other ="],
                ["::Assembly","::Missing"],["--filter","--llvm-filecheck"],[".link_deps()",".missing()"],
                ["= llvm_filecheck;","= filters;"],["join(\" \")","join(4)"],[".push(arg)",".push(other)"]]){
                expect(source).toContain(a);
                expect(()=>gen(source.replace(a,b))).toThrow();
            }
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},240_000);

test("real CLI argument processing and external runner calls in JIT and Native",()=>{
    const dir=mkdtempSync(join(tmpdir(),"rc2ts-suite-"));
    try{
        const entry=join(import.meta.dir,"compiletest-aot.ts");
        const standalone=buildProbe(dir,output);
        expect(standalone.causes,standalone.log).toBe(0);
        const {causes,log,probe}=buildProbe(dir,entry);
        expect(causes,log).toBe(0);
        for(const cmd of [[process.execPath,entry],[probe]]){
            const run=(...args:string[])=>Bun.spawnSync([...cmd,...args],{cwd:dir});
            const positive=run("--filter","a","--llvm-filecheck","old","--filter","🌞","--filter","","--llvm-filecheck","😃/檢查","--","-Z","--filter","--");
            expect(positive.exitCode,positive.stderr.toString()).toBe(0);
            expect(positive.stdout.toString().trim()).toBe("default,link,clean,run;assembly;tests/asm;a|🌞|;😃/檢查;true;build/tests/asm;-Z --filter -- -L fixture/deps");
            const missing="Missing `--llvm-filecheck` option";
            for(const [message,...args] of [[missing],[missing,"--llvm-filecheck"],[missing,"--filter"],
                ["Missing rustc flags (passed after `--`)","--llvm-filecheck","cc","--"],
                ['Unknown argument "😃\\n🚀"',"😃\n🚀"]]){
                const p=run(...args);
                expect(p.exitCode).toBe(1);
                expect(p.stderr.toString().trim()).toBe(message);
                expect(p.stdout.length).toBe(0);
            }
            const failure=run("--filter","fail","--llvm-filecheck","cc","--","-O");
            expect(failure.exitCode).not.toBe(0);
            expect(failure.stderr.toString()).toContain("external runner failed");
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},180_000);
