import {expect,test} from "bun:test";
import {closeSync,mkdtempSync,openSync,readFileSync,realpathSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {translationIndex} from "../src/main";
import {expandImports,importRules} from "../src/macro-imports";
import {groupEnd,hostCfg,rustTokens} from "../src/rust";
import {checkSimilarity,similarity} from "../src/similarity";
import {sourceOptions} from "../src/source-options";
import {translate} from "../src/translate";
import {auditProbe,buildProbe} from "./native-audit";

const compiler=realpathSync(resolve(import.meta.dir,"../compiler"));
const text=(file:string)=>readFileSync(file,"utf8");
const file=join(compiler,"rustc_driver_impl/src/print.rs");
const marker=join(compiler,"rustc_span/src/fatal_error.rs");

test("independent functions can follow textual macros without losing active declarations",()=>{
    const source=`/// As forwarded by a parent module
macro_rules! forward { ($($arg:tt)*) => { target!($($arg)*) }; }
/// Identity
pub fn identity(value: bool) -> bool { value }
pub fn second(other: bool) -> bool { other }`;
    const js=translate(source);
    for(const part of ["/// As forwarded","export const forward","/// Identity","function identity","function second"])
        expect(js).toContain(part);
    expect(()=>translate(source.replace("{ value }","{ forward!(value) }"))).toThrow();
    expect(()=>translate(source+"\npub fn unsupported(){unresolved_call!();}")).toThrow();
    expect(()=>translate(source.replace("fn identity","fn forward"))).toThrow();
});

async function writeModule(dir:string,arch:string){
    // This test only needs the original names and their reexports.
    // Provide a small library index without requiring a Rust checkout.
    const library=join(dir,"library");
    await Bun.write(join(library,"core/Cargo.toml"),'[package]\nname="core"\nedition="2024"\n');
    await Bun.write(join(library,"std/Cargo.toml"),'[package]\nname="std"\nedition="2024"\n[dependencies]\ncore={path="../core"}\n');
    await Bun.write(join(library,"core/src/lib.rs"),`
        pub mod fmt { pub struct Arguments<'a>(&'a str); pub struct Formatter<'a>(&'a str); pub trait Display {} pub type Result = (); }
        pub mod error { pub trait Error {} }
    `);
    await Bun.write(join(library,"std/src/lib.rs"),`
        pub use core::{fmt,error};
        pub mod panic { pub struct AssertUnwindSafe<T>(pub T); pub fn resume_unwind() {} pub fn catch_unwind() {} }
        pub mod io { pub trait Write {} mod stdio { pub fn stdout() {} pub fn stderr() {} } pub use stdio::*; }
    `);
    const options=sourceOptions(["--compiler-targets","--library="+library]);
    const index=translationIndex(compiler,dir,hostCfg(arch,"linux"),options);
    const done=new Map<string,string>();
    function build(path:string){
        const target=index.target(path),source=text(path);
        const resolver=index.resolver(path,target,dep=>done.get(dep),true);
        const generated=translate(source,target,resolver);
        checkSimilarity(path,source,generated);
        done.set(path,generated);
        return {source,target,generated};
    }
    const dep=build(marker),main=build(file);
    return {index,done,main,dep};
}

const entry=`
import {print,safe_print,safe_println} from "./rustc_driver_impl/src/print";
import {catch_fatal_errors} from "./rustc_span/src/fatal_error";
const args=['"測試"',',','ident'];
let count=0,closed=0;
function* pieces(){
    try{
        count++;
        yield "資料🦀\\0\\n";
        count++;
        yield safe_print(args)+safe_println(args)+"\\n";
    }finally{closed++;}
}
function* panics(){throw "format panic";}
let escaped=false;
try{print(panics())}catch(value){escaped=value==="format panic";}
if(!escaped)throw Error("formatter panic became an I/O error");
const outcome=catch_fatal_errors(()=>print(pieces()));
if(closed!==1)throw Error("missing generator cleanup");
if(outcome.ok && count===2){
    print("no final newline");
    console.error("written");
}else if(!outcome.ok && count===1)console.error("failed");
else throw Error("unexpected write result");
`;

test("the selected transcribers and the write failure unwind in JIT and Native",async()=>{
    const root=mkdtempSync(join(tmpdir(),"macro-functions-"));
    try{
        for(const arch of ["arm64","x64"]){
            const dir=join(root,arch),config=join(dir,"tsconfig.json");
            const {index,done,main,dep}=await writeModule(dir,arch);
            const {source,target,generated}=main;
            expect(similarity(source,generated)).toBeGreaterThanOrEqual(.6);
            for(const {target:path,generated:ts} of [main,dep])await Bun.write(path,ts);
            await index.writePaths(done);
            expect(auditProbe(dir,target,config).causes).toBe(0);
            const runner=join(dir,"run.ts");
            await Bun.write(runner,entry);
            const {probe,causes}=buildProbe(dir,runner,config);
            expect(causes).toBe(0);
            const args=rustTokens('"測試", ident'),raw=rustTokens(source),expansions:string[][]=[];
            for(const name of ["safe_print","safe_println"]){
                const i=raw.findIndex((x,j)=>x===name&&raw[j-2]==="macro_rules")+1;
                const rules=importRules(raw.slice(i+1,groupEnd(raw,i)-1),true);
                expansions.push(expandImports(rules,args)!);
            }
            // A read-only descriptor makes writes fail without altering the
            // test process's own stdout or relying on a platform null device.
            const fd=openSync(runner,"r");
            try{
                for(const cmd of [[process.execPath,"--tsconfig-override="+config,runner],[probe]]){
                    const run=Bun.spawnSync(cmd,{cwd:dir});
                    expect(run.exitCode,run.stderr.toString()).toBe(0);
                    expect(run.stderr.toString()).toBe("written\n");
                    const out=run.stdout.toString();
                    expect(out).toStartWith("資料🦀\0\n");
                    expect(out).toEndWith("\nno final newline");
                    expect(rustTokens(out.slice("資料🦀\0\n".length,-"no final newline".length))).toEqual(expansions.flat());
                    const error=Bun.spawnSync(cmd,{cwd:dir,stdout:fd});
                    expect(error.exitCode,error.stderr.toString()).toBe(0);
                    expect(error.stderr.toString()).toBe("failed\n");
                }
            }finally{closeSync(fd);}
            const gen=(rust:string)=>translate(rust,target,index.resolver(file,target,dep=>done.get(dep),true));
            for(const [a,b] of [
                ["Write as _","Read as _"],["std::fmt","std::io"],[".is_err()",".is_ok()"],
                ["write_fmt(args)","write_fmt(other)"],["FatalError.raise","FatalError.other"],
                ["rustc_errors::","elsewhere::"],["fmt::Arguments","fmt::Formatter"],
                ["pub(crate) fn","#[test] pub(crate) fn"],["io::stdout","io::other"],
            ])expect(()=>gen(source.replace(a,b)),a).toThrow();
            const changed=source.replaceAll("safe_print","輸出")
                .replace("::print::print","::print::報告").replace("fn print(args","fn 報告(args").replace("io::stdout","io::stderr");
            expect(gen(changed)).toContain("export const 輸出ln");
            expect(gen(changed)).toContain("export function 報告");
            expect(gen(changed)).toContain("io.stderr().write_fmt(args).is_err()");
            expect(()=>translate(source,target,index.resolver(file,target,()=>undefined,true))).toThrow();
        }
    }finally{rmSync(root,{recursive:true,force:true});}
},120_000);
