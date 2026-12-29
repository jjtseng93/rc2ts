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
import {Caller,probe} from "./by-value-aot";
import {link,rust_take_both,type Big,type Aligned} from "../output/rustc_codegen_gcc/tests/run/overaligned_byval_abi";

const root=resolve(import.meta.dir,".."),compiler=join(root,"compiler");
const base="rustc_codegen_gcc/tests/run/overaligned_byval_abi";
const source=readFileSync(join(compiler,base+".rs"),"utf8");
const output=join(root,"output",base+".ts");

test("C records preserve alignment, fields, guards and full integer width",async()=>{
    const dir=mkdtempSync(join(tmpdir(),"rc2ts-repr-"));
    try{
        const opts=sourceOptions(["--compiler-targets","--library=../rust/library"]);
        for(const arch of ["arm64","x64"]){
            const index=translationIndex(compiler,join(dir,arch),hostCfg(arch,"linux"),opts);
            const file=join(compiler,base+".rs"),target=index.target(file),resolver=index.resolver(file,target,()=>undefined,true);
            const gen=(s:string)=>translate(s,target,resolver),ts=gen(source);
            expect(readFileSync(output,"utf8")).toEndWith(ts);
            expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
            await Bun.write(target,ts);await index.writePaths(new Map([[file,ts]]));
            expect(Bun.spawnSync([process.execPath,target]).exitCode).toBe(0);
            expect(gen(source.replaceAll("Big","Block").replaceAll("third","right").replaceAll("align(64)","align(128)"))).toContain("align:128");
            expect(gen(source.replace("a: 1,","a: 9223372036854775807,"))).toContain("9223372036854775807n");
            for(const [a,b] of [["a: 1,","a: 9223372036854775808,"],["x: 42","x: 2147483648"],["align(64)","align(48)"],
                ["align(64)","align(1073741824)"],["first.c","first.z"],["fn c_take_both","fn c_other"],
                ["c: 3","d: 3"],["c: 6","b: 6"],["as i32","as u32"],["*const *const u8","*const u8"]]){
                expect(source).toContain(a);
                expect(()=>gen(source.replaceAll(a,b))).toThrow();
            }
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},180_000);

test("by-value arguments are isolated and round trip across aligned byte storage",()=>{
    const c=new Caller(),run=link(c);
    expect(run(0,[])).toBe(0);
    const f=c.fromRust;
    expect(f.bytes.equals(c.fromC.bytes)).toBe(true);
    expect(f.bytes.subarray(24,64).every(n=>!n)).toBe(true);
    expect(f.bytes.subarray(68,128).every(n=>!n)).toBe(true);
    expect(f.bytes.subarray(196,256).every(n=>!n)).toBe(true);
    const a=f.readBig(0),b=f.readAligned(64),d=f.readBig(128),e=f.readAligned(192);
    a.a=(1n<<62n)+1n;
    f.write(a,b,d,e);
    expect(f.call()).toBe(0);
    expect(f.readBig(0).a).toBe(a.a);
    a.a=0n;
    expect(f.call()).toBe(0);
    expect(rust_take_both(a,b,d,e)).toBe(5);
    for(const [at,code] of [[0,5],[64,6],[128,7],[192,8]]){
        const frame=c.fromC;
        frame.bytes[at]^=1;expect(frame.call()).toBe(code);frame.bytes[at]^=1;
    }
    expect(()=>f.write({...a,b:1n<<63n},b,d,e)).toThrow();
    expect(()=>f.write(a,{...b,x:2**31},d,e)).toThrow();
    class Mutate extends Caller{
        override c_take_both(first:Big,second:Aligned,third:Big,fourth:Aligned){
            const result=super.c_take_both(first,second,third,fourth);
            first.a=-5n;second.x=8;return result;
        }
    }
    const external=new Mutate(),call=link(external);
    expect(call(0,[])).toBe(0);
    expect(call(0,[])).toBe(0);
    expect(external.fromRust.readBig(0).a).toBe(1n);
    expect(link({c_take_both(){return 9;},c_call_rust(){throw Error("unreachable");}})(0,[])).toBe(9);
    if(false){
        // @ts-expect-error repr alignment participates in the C type
        rust_take_both(a,{align:8,x:42},d,e);
    }
});

test("by-value call chain runs in JIT and Native",()=>{
    expect(probe()).toBe("0,64,128,192,256,256");
    const dir=mkdtempSync(join(tmpdir(),"rc2ts-by-value-"));
    try{
        for(const entry of [output,join(import.meta.dir,"by-value-aot.ts")]){
            const {causes,log,probe:binary}=buildProbe(dir,entry);
            expect(causes,log).toBe(0);
            for(const cmd of [[process.execPath,entry],[binary]]){
                const p=Bun.spawnSync(cmd,{cwd:dir});
                expect(p.exitCode,p.stderr.toString()).toBe(0);
                expect(p.stdout.toString().trim()).toBe(entry===output?"":probe());
            }
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},150_000);
