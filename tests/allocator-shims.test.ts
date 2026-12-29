import {symbolDeps} from "./allocator-fixture";
import {test,expect} from "bun:test";
import {mkdtempSync,rmSync,readFileSync} from "node:fs";
import {join,resolve} from "node:path";
import {tmpdir} from "node:os";
import {flagSources,implFlagRules} from "./bitflags-fixture";
import {deriveRegistration} from "./derivation";
import {sourceOptions} from "../src/source-options";
import {hostCfg} from "../src/rust";
import {moduleIndex} from "../src/modules";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";
import {declarations} from "./gcc-declarations";
import {Crate,Target,run} from "./allocator-shims-aot";
import {codegen} from "../output/rustc_codegen_gcc/src/allocator";
import {ALLOCATOR_METHODS,AllocatorTy} from "../output/rustc_ast/src/expand/allocator";
import {mangle_internal_symbol} from "../output/rustc_symbol_mangling/src/v0.internal";
import {Visibility} from "../output/rustc_codegen_gcc/src/allocator.api";
import {SymbolVisibility} from "../output/rustc_target/src/spec/index";
import {encode} from "node:punycode";
const root=resolve(import.meta.dir,".."),id="rustc_codegen_gcc/src/allocator",compiler=join(root,"compiler");
const output=join(root,"output"),file=join(compiler,id+".rs"),target=join(output,id+".ts");
const read=(f:string)=>readFileSync(f,"utf8");
test("retranslate allocator methods and GCC wrappers on both targets",async()=>{
    const dir=mkdtempSync(join(tmpdir(),"rc2ts-shims-"));
    try{
        const flags=join(dir,"flags"),gcc=join(dir,"gccjit");
        const rules=implFlagRules.replace("bits: u8","bits: u16").replace("impl_bits!(u8,i8,);","impl_bits!(u8,i8,);impl_bits!(u16,i16,);");
        for(const [key,s] of Object.entries(flagSources))await Bun.write(join(flags,key),key.endsWith(".rs")?rules:s);
        await Bun.write(join(gcc,"Cargo.toml"),'[package]\nname="gccjit"\nversion="8.0.0"\nedition="2021"');
        for(const [k,v] of Object.entries(declarations))await Bun.write(join(gcc,"src",k+".rs"),v);
        const deps=[flags,gcc,...await symbolDeps(dir)];
        const {targets}=sourceOptions(["--compiler-targets"]);
        for(const arch of ["arm64","x64"]){
            const db=moduleIndex(compiler,output,hostCfg(arch),await deriveRegistration(dir),"../rust/library",deps,undefined,undefined,new Map([["CFG_RELEASE","release"]]),targets);
            const resolver=db.resolver(file,target,dep=>read(db.target(dep)),true);
            const gen=(src:string)=>translate(src,target,resolver),src=read(file),code=gen(src);
            expect(read(target)).toEndWith(code);
            expect(similarity(src,code)).toBeGreaterThanOrEqual(.6);
            for(const line of src.match(/\/\/[^\n]+/g)??[])expect(code).toContain(line);
            const changed=gen(src.replaceAll("create_wrapper_function","生成")
                .replaceAll('"param{}"','"參數🐈{}"').replace('"entry"','"起點"'));
            expect(changed).toContain("生成(tcx,");
            expect(changed).toContain("參數🐈");
            expect(changed).toContain('"起點"');
            for(const [a,b] of [["add_eval","unknown"],["default_fn_name(method","global_fn_name(method"],
                ["AllocatorTy::Ptr =>","AllocatorTy::Usize =>"],["FnAttribute::Visibility","FnAttribute::Section"]]){
                expect(src).toContain(a);
                expect(()=>gen(src.replace(a,b))).toThrow();
            }
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},180_000);

test("v0 escape, fixed-width disambiguation, UTF-8 and literal spellings",()=>{
    for(const [hash,dis] of [[0n,""],[1n,"s_"],[2n,"s00000000000_"],[0xffffffffffffffffn,"slYGhA16ahyd_"]] as const){
        const tcx=new Crate(hash);
        for(const s of ["rust_eh_personality","__isOSVersionAtLeast","__isPlatformVersionAtLeast"])
            expect(mangle_internal_symbol(tcx,s)).toBe(s);
        for(const s of ["A","_","__rust_alloc","90","", "é","e\u0301","🐈","前_🦀後","e_🚀🚀猫","aβωβ23"]){
            const unicode=/[^\x00-\x7f]/.test(s);
            const id=unicode?encode(s).replace("-","_"):s;
            expect(mangle_internal_symbol(tcx,s)).toBe("_RNvC"+dis+"7___rustc"+(unicode?"u":"")+id.length+(/^[_0-9]/.test(id)?"_":"")+id);
        }
        expect(()=>mangle_internal_symbol(tcx,"a-")).toThrow("bad byte 45");
        expect(()=>mangle_internal_symbol(tcx,"a".repeat(4000)+"\u{10ffff}")).toThrow("punycode encoding failed");
    }
});

test("pointer width, visibility, layout order, return, extern and void sentinels",()=>{
    const tcx=new Crate(0n);
    for(const bits of [16,32,64]){
        tcx.target.pointer_width=bits;
        for(const [input,outputVis] of [[SymbolVisibility.Interposable,Visibility.Default],[SymbolVisibility.Protected,Visibility.Protected],[SymbolVisibility.Hidden,Visibility.Hidden]] as const){
            tcx.visibility=input;
            const gcc=new Target();
            codegen(tcx,gcc,"",ALLOCATOR_METHODS);
            const t=gcc.trace;
            expect(t.slice(0,8)).toEqual(["type u"+bits,"type i8","type ()","param0 u"+bits,"param1 u"+bits,
                "func 0 i8* _RNvC7___rustc12___rust_alloc 2 false","visibility "+outputVis,"entry"]);
            expect(t.filter(x=>x==="visibility "+Visibility.Hidden)).toHaveLength(input===SymbolVisibility.Hidden?9:4);
            expect(t.filter(x=>x.startsWith("call "))).toEqual(["call 2","call 3","call 4","call 2"]);
            expect(t.filter(x=>x==="eval"||x==="void"||x==="return")).toEqual(["return","eval","void","return","return","void"]);
            expect(t.slice(-3)).toEqual(["visibility "+outputVis,"entry","void"]);
            expect(t.at(-4)).toContain("__rust_no_alloc_shim_is_unstable_v2");
        }
    }
    const m=ALLOCATOR_METHODS[0];
    expect(()=>codegen(tcx,new Target(),"",[{...m,output:AllocatorTy.Ptr}])).toThrow("invalid allocator output");
    expect(()=>codegen(tcx,new Target(),"",[{...m,inputs:[{name:"a",ty:AllocatorTy.Unit}]}])).toThrow("invalid allocator arg");
    tcx.target.pointer_width=128;
    expect(()=>codegen(tcx,new Target(),"",[])).toThrow("Unsupported target word size");
});
test("allocator methods and Unicode mangling in the same JIT and Native caller",()=>{
    const dir=mkdtempSync(join(tmpdir(),"rc2ts-shims-"));
    try{
        for(const f of [target,join(output,id+".api.ts"),join(output,"rustc_codegen_gcc/src/base.visibility.ts"),join(output,"rustc_symbol_mangling/src/v0.api.ts"),join(output,"rustc_symbol_mangling/src/v0.internal.ts")]){
            const {causes,log}=auditProbe(dir,f);
            expect(causes,log).toBe(0);
        }
        const entry=join(import.meta.dir,"allocator-shims-aot.ts");
        const {probe,causes,log}=buildProbe(dir,entry);
        expect(causes,log).toBe(0);
        for(const cmd of [[process.execPath,entry],[probe]]){
            const result=Bun.spawnSync(cmd,{cwd:dir});
            expect(result.exitCode,result.stderr.toString()).toBe(0);
            expect(result.stdout.toString().trim()).toBe(run());
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},160_000);
