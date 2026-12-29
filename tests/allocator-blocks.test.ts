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
import {clifDeps} from "./clif-factory-fixture";
import {Model,constructors,run} from "./allocator-blocks-aot";
import {Crate} from "./allocator-shims-aot";
import {ALLOCATOR_METHODS,AllocatorTy} from "../output/rustc_ast/src/expand/allocator";
import {codegen} from "../output/rustc_codegen_cranelift/src/allocator";
import {CallConv} from "../output/rustc_codegen_cranelift/src/allocator.api";

const root=resolve(import.meta.dir,".."),id="rustc_codegen_cranelift/src/allocator",compiler=join(root,"compiler");
const output=join(root,"output"),file=join(compiler,id+".rs"),target=join(output,id+".ts");
const read=(f:string)=>readFileSync(f,"utf8");
test("Cranelift inst_builder generator, ABI constructors and both compiler targets",async()=>{
    const dir=mkdtempSync(join(tmpdir(),"rc2ts-blocks-"));
    try{
        const symbols=await symbolDeps(dir);
        const {targets}=sourceOptions(["--compiler-targets"]);
        for(const [arch,changed] of [["arm64",false],["x64",false],["arm64",true]] as const){
            const deps=[...symbols,...await clifDeps(dir,changed)];
            const db=moduleIndex(compiler,output,hostCfg(arch),await deriveRegistration(dir),"../rust/library",deps,undefined,undefined,new Map([["CFG_RELEASE","release"]]),targets);
            const resolver=db.resolver(file,target,dep=>read(db.target(dep)),true);
            const gen=(src:string)=>translate(src,target,resolver),src=read(file);
            if(changed){expect(()=>gen(src)).toThrow();continue;}
            const code=gen(src);
            expect(read(target)).toEndWith(code);
            expect(similarity(src,code)).toBeGreaterThanOrEqual(.6);
            for(const line of src.match(/\/\/[^\n]+/g)??[])expect(code).toContain(line);
            const renamed=gen(src.replace("fn codegen","fn 建構").replace("invalid allocator arg","無效的參數🐈"));
            expect(renamed).toContain("建構");
            expect(renamed).toContain("無效的參數🐈");
            for(const [a,b] of [["Linkage::Export","Linkage::Import"],["seal_all_blocks","other"],["AllocatorTy::Ptr =>","AllocatorTy::Usize =>"]]){
                expect(src).toContain(a);
                expect(()=>gen(src.replace(a,b))).toThrow();
            }
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},240_000);

test("each wrapper calls its own imported function and returns a copy of the call results",()=>{
    const m=new Model();
    codegen(new Crate(1n),m,ALLOCATOR_METHODS,constructors(m));
    expect(m.functions).toHaveLength(5);
    expect(m.symbols).toHaveLength(9);
    for(const [i,n] of [2,3,4,2].entries()){
        const sig=m.signatures.get(i*2)!;
        expect(sig).toBe(m.signatures.get(i*2+1)!);
        expect(sig.params.map(t=>t.value_type)).toEqual(Array(n).fill(64));
        expect(sig.returns.map(t=>t.value_type)).toEqual(i===1?[]:[64]);
        expect(sig.call_conv).toBe(CallConv.SystemV);
        const method=ALLOCATOR_METHODS[i].name;
        expect(m.symbols[2*i]).toStartWith("4 _RNvCs_7___rustc");
        expect(m.symbols[2*i]).toEndWith("__rust_"+method);
        expect(m.symbols[2*i+1]).toStartWith("0 _RNvCs_7___rustc");
        expect(m.symbols[2*i+1]).toEndWith("__rdl_"+method);
        expect(m.functions[i].events).toEqual([
            "create","switch 7",...Array(n).fill("param 7 64"),
            "call "+(2*i+1)+" "+Array.from({length:n},(_,j)=>j).join(","),
            "results 11",i===1?"return ":"return 13","seal","finalize "+CallConv.SystemV,
        ]);
    }
    expect(m.symbols[8]).toEndWith("__rust_no_alloc_shim_is_unstable_v2");
    expect(m.functions[4].events).toEqual(["create","switch 7","return ","seal","finalize "+CallConv.SystemV]);
    expect(m.contextCalls.filter(x=>x==="parameter")).toHaveLength(14);
    expect(m.contextCalls.filter(x=>x!=="parameter")).toEqual(Array(5).fill(["context","state","builder"]).flat());
});
test("failed declarations and definitions stop at the corresponding unwrap",()=>{
    for(const id of [0,1,8,-2]){
        const m=new Model();
        m.failAt=id;
        expect(()=>codegen(new Crate(0n),m,ALLOCATOR_METHODS,constructors(m))).toThrow("backend failure");
        expect(m.symbols).toHaveLength(id===-2?2:id+1);
        expect(m.functions).toHaveLength(id===-2?1:id===8?4:0);
    }
    const m=new Model();
    const bad={...ALLOCATOR_METHODS[0],output:AllocatorTy.Layout};
    expect(()=>codegen(new Crate(0n),m,[bad],constructors(m))).toThrow("invalid allocator output");
    expect(m.symbols).toEqual([]);
});
test("module, builders and translated allocator methods in the same JIT and Native caller",()=>{
    const dir=mkdtempSync(join(tmpdir(),"rc2ts-shims-"));
    try{
        for(const f of [target,join(output,id+".api.ts"),join(output,"rustc_codegen_cranelift/src/common.wrapper.ts")]){
            const {causes,log}=auditProbe(dir,f);
            expect(causes,log).toBe(0);
        }
        const entry=join(import.meta.dir,"allocator-blocks-aot.ts");
        const {probe,causes,log}=buildProbe(dir,entry);
        expect(causes,log).toBe(0);
        for(const cmd of [[process.execPath,entry],[probe]]){
            const result=Bun.spawnSync(cmd,{cwd:dir});
            expect(result.exitCode,result.stderr.toString()).toBe(0);
            expect(result.stdout.toString().trim()).toBe(run());
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},160_000);
