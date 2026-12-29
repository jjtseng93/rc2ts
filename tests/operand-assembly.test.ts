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
import {Blocks,call,run} from "./operand-assembly-aot";

const root=resolve(import.meta.dir,".."),id="rustc_codegen_gcc/src/intrinsic/amx",compiler=join(root,"compiler");
const output=join(root,"output"),file=join(compiler,id+".rs"),target=join(output,id+".ts");
const read=(f:string)=>readFileSync(f,"utf8");
import {jitInterface} from "./gcc-fixture";
test("retranslate instruction tables, forwarding rules and borrowed handles",async()=>{
    const dir=mkdtempSync(join(tmpdir(),"rc2ts-assembly-"));
    try{
        const gcc=join(dir,"gccjit");
        await Bun.write(join(gcc,"Cargo.toml"),'[package]\nname="gccjit"\nversion="8.0.0"\nedition="2021"');
        for(const [k,v] of Object.entries(jitInterface))await Bun.write(join(gcc,"src",k+".rs"),v);
        const {targets}=sourceOptions(["--compiler-targets"]);
        for(const arch of ["arm64","x64"]){
            const db=moduleIndex(compiler,output,hostCfg(arch),await deriveRegistration(dir),"../rust/library",[gcc],undefined,undefined,new Map([["CFG_RELEASE","release"]]),targets);
            const resolver=db.resolver(file,target,dep=>read(db.target(dep)),true);
            const gen=(src:string)=>translate(src,target,resolver),src=read(file),code=gen(src);
            expect(read(target)).toEndWith(code);
            expect(similarity(src,code)).toBeGreaterThanOrEqual(.6);
            for(const line of src.match(/\/\/[^\n]+/g)??[])expect(code).toContain(line);
            const changed=gen(src.replaceAll("tile_row","row_mode").replaceAll("tile_asm","table")
                .replace('"llvm.x86.tilezero"','"🐈"').replace('"memory"','"記憶體"'));
            for(const token of ["row_mode(","table(","記憶體","🐈"])expect(changed).toContain(token);
            for(const [from,to] of [
                ["llvm.x86.tilezero","llvm.x86.tilerelease"],["set_volatile_flag(true)","set_volatile_flag(false)"],
                ["add_output_operand","bad_output_operand"],["BuilderMethods,","MissingMethods,"],
                ["gccjit::","unknown::"],['"tilemovrow", register','"tilemovrow", absent'],
                ["builder.usize_type","builder.isize_type"],
            ]){
                expect(src).toContain(from);
                expect(()=>gen(src.replace(from,to))).toThrow();
            }
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},180_000);

test("all source spellings preserve template, constraints, widths, creation order and effects",()=>{
    const names=[...read(file).matchAll(/"llvm\.x86\.([^"]+)"\s*=>/g)].map(m=>m[1]);
    expect(names).toHaveLength(31);
    for(const width of ["u64","u32"])for(const name of names){
        const b=new Blocks(width);
        const memory=/^tile(load|store)/.test(name);
        const vector=/^(tcvtrow|tilemovrow)/.test(name);
        const n=vector?2:name==="tilezero"?1:name==="tilerelease"?0:3;
        const result=call(b,name,n);
        const mnemonic=memory?name.slice(0,-2):vector?name.replace(/i$/,""):name;
        const asm=memory
            ?mnemonic+(name.startsWith("tilestore")?" {%%tmm%c0, (%1,%2,1)|[%1+%2*1], tmm%c0}":" {(%1,%2,1), %%tmm%c0|tmm%c0, [%1+%2*1]}")
            :vector?mnemonic+" {%2, %%tmm%c1, %0|%0, tmm%c1, %2}"
            :n===3?mnemonic+" {%%tmm%c2, %%tmm%c1, %%tmm%c0|tmm%c0, tmm%c1, tmm%c2}"
            :n===1?"tilezero {%%tmm%c0|tmm%c0}":"tilerelease";
        const expected:string[]=[];
        if(memory)expected.push("cast 位置 a2 "+width);
        if(vector)expected.push("temp kernel 位置 type simd");
        expected.push("asm 位置 "+asm,"volatile true");
        if(vector)expected.push("out null =v tmp");
        if(n>0)expected.push("in null i a0 i64");
        if(n>1)expected.push("in null "+(memory||vector&&!name.endsWith("i")?"r":"i")+" a1 i64");
        if(n>2)expected.push(memory?"in null l a2 "+width:"in null i a2 i64");
        if(memory)expected.push("clobber memory");
        if(!vector)expected.push("zero isize");
        expect(b.trace).toEqual(expected);
        expect(result?.id).toBe(vector?"tmp":"0");
        expect(result?.get_type()).toBe(vector?"type simd":"isize");
    }
});

test("unknown names decline, bad arity fails after output allocation but before assembly",()=>{
    const b=new Blocks("u64");
    expect(call(b,"❓",3)).toBeNull();
    expect(()=>call(b,"tileloadd64",1)).toThrow("unexpected signature for `llvm.x86.tileloadd64`");
    expect(b.trace).toEqual([]);
    expect(()=>call(b,"tcvtrowps2phhi",3)).toThrow("unexpected signature");
    expect(b.trace).toEqual(["temp kernel 位置 type simd"]);
});
test("all memory, output, tile-only and fallback cases in the same JIT and Native caller",()=>{
    const dir=mkdtempSync(join(tmpdir(),"rc2ts-asm-"));
    try{
        for(const f of [target,join(output,id+".api.ts")]){
            const {causes,log}=auditProbe(dir,f);
            expect(causes,log).toBe(0);
        }
        const entry=join(import.meta.dir,"operand-assembly-aot.ts");
        const {probe,causes,log}=buildProbe(dir,entry);
        expect(causes,log).toBe(0);
        for(const cmd of [[process.execPath,entry],[probe]]){
            const result=Bun.spawnSync(cmd,{cwd:dir});
            expect(result.exitCode,result.stderr.toString()).toBe(0);
            expect(result.stdout.toString().trim()).toBe(run());
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},160_000);
