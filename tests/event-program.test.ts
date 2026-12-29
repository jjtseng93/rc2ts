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
import {panic_api,u64} from "../src/host-events";
import {main} from "../output/rustc_codegen_gcc/build_system/src/unwinding_difftest/program/main";

const root=resolve(import.meta.dir,".."),compiler=join(root,"compiler");
const project="rustc_codegen_gcc/build_system/src/unwinding_difftest/program";
const file=(id:string)=>join(compiler,project,id+".rs");
const output=(id:string)=>join(root,"output",project,id+".ts");
const read=(file:string)=>readFileSync(file,"utf8");

test("joined parts use the same statics and still require the separately generated body",async()=>{
    const dir=mkdtempSync(join(tmpdir(),"rc2ts-parts-"));
    try{
        const opts=sourceOptions(["--compiler-targets","--library=../rust/library"]);
        for(const arch of ["arm64","x64"]){
            const index=translationIndex(compiler,join(dir,arch),hostCfg(arch,"linux"),opts);
            const files=new Map<string,string>();
            function gen(id:string,input:string){
                const f=file(id),target=index.target(f);
                return translate(input,target,index.resolver(f,target,path=>files.get(path),true));
            }
            const head=read(file("prelude")),tail=read(file("main"));
            expect(()=>gen("main",tail)).toThrow();
            for(const id of ["prelude","main"]){
                const f=file(id),target=index.target(f),s=read(f),ts=gen(id,s);
                expect(read(output(id))).toEndWith(ts);
                expect(similarity(s,ts)).toBeGreaterThanOrEqual(.6);
                files.set(f,ts);await Bun.write(target,ts);
            }
            await index.writePaths(files);
            expect(Bun.spawnSync([process.execPath,index.target(file("main"))]).exitCode).toBe(0);
            expect(gen("main",tail.replace("body()","other()"))).toContain("main(other:()=>void)");
            expect(gen("prelude",head.replaceAll("PANICKING_DROP","DESTROY").replace("pd{id}","🧪{id}"))).toContain("case DESTROY:println(`🧪${id}`)");
            expect(gen("main",tail.replace("end:{}","🌟@end:{}"))).toContain('"🌟@end:"');
            for(const [from,to] of [["AtomicU64; 4096","AtomicU64; 1024"],["Ordering::Relaxed","Ordering::Acquire"],
                ["STEP: u64 = 1;","STEP: u64 = 2;"],["std::cell::Cell","std::cell::RefCell"],
                ["kind << 32","kind << 8"],["B(D, D)","B(D, X)"],["step(self.0);","step(0);"]]){
                expect(head).toContain(from);
                expect(()=>gen("prelude",head.replace(from,to))).toThrow();
            }
            expect(()=>gen("main",tail.replace("body()","print_log()"))).toThrow();
            expect(()=>gen("main",tail.replace("LOG.len()","STEPS.len()"))).toThrow();
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
    if(false){
        // @ts-expect-error The upstream generator inserts this function.
        main();
    }
    expect(()=>panic_api.catch_unwind(()=>{throw Error("host exception");})).toThrow("host exception");
    expect(()=>u64(2**32)).toThrow();
},180_000);

test("panic hooks, reverse disposal, field order, bounded recording, panic during unwinding",()=>{
    const dir=mkdtempSync(join(tmpdir(),"rc2ts-event-"));
    try{
        for(const id of ["prelude","main"]){
            const {causes,log}=buildProbe(dir,output(id));
            expect(causes,log).toBe(0);
        }
        const entry=join(import.meta.dir,"event-aot.ts");
        const {causes,log,probe}=buildProbe(dir,entry);
        expect(causes,log).toBe(0);
        for(const cmd of [[process.execPath,entry],[probe]]){
            const run=(...args:string[])=>Bun.spawnSync([...cmd,...args],{cwd:dir});
            for(const [expected,...args] of [
                ["s2,pd1,s1,c3:false,s4,d5,end:false,steps:3"],
                ["s2,pd1,s1,c3:true,s4,d5,end:false,steps:3","1"],
                ["s2,pd1,s1,c3:true,s4,d5,end:false,steps:3","2"],
                ["s2,pd1,s1,c3:false,s4,d5,end:true,steps:3","3"],
                ["d9,d10,d6,pd7,s7,d8,end:false,steps:1","-1","owned"],
                ["d9,d10,d6,pd7,s7,d8,end:true,steps:1","1","owned"],
            ]){
                const p=run(...args);
                expect(p.exitCode,p.stderr.toString()).toBe(0);
                expect(p.stdout.toString().trim().split("\n").join(",")).toBe(expected);
            }
            const overflow=run("0","overflow");
            expect(overflow.exitCode).toBe(0);
            const lines=overflow.stdout.toString().trim().split("\n");
            expect(lines).toHaveLength(4099);
            expect(lines.slice(-4)).toEqual(["c4095:true","log overflow","end:false","steps:0"]);
            for(const arg of ["not-a-number","9223372036854775808"])expect(run(arg).exitCode).not.toBe(0);
            const nested=run("1","nested");
            expect(nested.exitCode).not.toBe(0);
            expect(nested.stdout.toString()).toBe("pd1\ns1\n");
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},240_000);
