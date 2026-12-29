import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {moduleIndex} from "../src/modules";
import {sourceOptions} from "../src/source-options";
import {translate} from "../src/translate";
import {constSources} from "./variant-derive";
import {bits} from "./type-folder-fixture";
import {deriveRegistration} from "./derivation";
import {join,resolve} from "node:path";
import {configuredItems,rustTokens,hostCfg} from "../src/rust";
import {patternSyntax} from "../src/type-pattern-print";
import {checkedFlagComputation} from "../src/pattern-flag-inputs";
import {ScalarInt} from "../src/const-scalar";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";
import {Err,Ok,type fmt} from "../src/compat";
import {Pattern as Pat} from "../output/rustc_middle/src/ty/pattern.api";
import {impl,Deref_for_Pattern,rustc_type_ir_inherent_IntoKind_for_Pattern,type Pattern} from "../output/rustc_middle/src/ty/pattern";
import {Binder,type TyKind,type Const,type Interner} from "../output/rustc_type_ir/src/flags.values";
import type {ConstKind} from "../output/rustc_type_ir/src/const_kind";

const root=resolve(import.meta.dir,".."),path="rustc_middle/src/ty/pattern",flags="rustc_type_ir/src/flags";
const read=(file:string)=>readFileSync(join(root,file),"utf8");
const source=read("compiler/"+path+".rs"),state=read("compiler/"+flags+".rs");
test("match projections retain their own Rust source, arms and operations",()=>{
    for(const arch of ["arm64","x64"]){
        const gen=(s:string)=>patternSyntax(configuredItems(rustTokens(s,true),hostCfg(arch)).tokens)("./pattern.api");
        const ts=gen(source);
        expect(read("output/"+path+".ts")).toEndWith(ts);
        expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
        expect(gen(source.replaceAll("pats","模式").replace("fn flags(","// 🦀\nfn flags("))).toContain("模式.slice");
        for(const [from,to] of [["use crate::ty","use super::ty"],["idx.max","idx.min"],["end == max","end != max"],
            ["char::MAX","char::MIN"],["{pat:?}","{pat}"],["try_to_value()","to_value()"]]){
            expect(source).toContain(from);
            expect(()=>gen(source.replace(from,to))).toThrow();
        }
    }
    const nested=state.replace(/fn add_flags\([^]*?\n    }/,method=>"fn wrapper(){"+method+"}");
    expect(nested).not.toBe(state);
    expect(()=>checkedFlagComputation(rustTokens(nested))).toThrow();
    const f=checkedFlagComputation(rustTokens(state));
    expect(read("output/"+flags+".constant.ts")).toEndWith(f.ts);
    expect(similarity(f.rs,f.ts)).toBeGreaterThanOrEqual(.6);
    for(const [from,to] of [["fn add_flags(","unsafe fn add_flags("],["binder.shifted_in(1)","binder.shifted_in(2)"],["cv.valtree()","cv.other()"],
            ["self.add_is_rigid(is_rigid)","self.add_is_rigid(other)"],["self.flags |= flags","self.flags = flags"]]){
        expect(state).toContain(from);
        expect(()=>checkedFlagComputation(rustTokens(state.replaceAll(from,to)))).toThrow();
    }
});

test("a detached output resolves the scalar runtime from its own generated paths",async()=>{
    const dir=mkdtempSync(join(tmpdir(),"pattern-runtime-"));
    try{
        const compiler=join(root,"compiler"),file=join(compiler,path+".rs");
        const {targets}=sourceOptions(["--compiler-targets"]);
        const deps=await constSources(dir),macros=await deriveRegistration(dir),flagDir=join(dir,"bitflags-2.13.2");
        await Bun.write(join(flagDir,"Cargo.toml"),'[package]\nname="bitflags"\nversion="2.13.2"\nedition="2021"\n');
        await Bun.write(join(flagDir,"src/lib.rs"),bits);
        for(const arch of ["arm64","x64"]){
            const out=join(dir,"nested",arch),cfg=hostCfg(arch,"linux");
            const index=moduleIndex(compiler,out,cfg,macros,"../rust/library",[flagDir,...deps],undefined,undefined,undefined,targets);
            const dest=index.target(file);
            const inputs=new Set([file,...["pattern","term_kind","ty/alias","const_kind","error"]
                .map(name=>join(compiler,"rustc_type_ir/src/"+name+".rs"))]);
            const tree=new Map<string,string>(),active=new Set<string>();
            function compile(input:string,probe?:"type-only"):string|undefined{
                if(!inputs.has(input))return;
                if(active.has(input))return probe?undefined:"";
                if(tree.has(input))return tree.get(input);
                active.add(input);
                const target=index.target(input);
                const ts=translate(readFileSync(input,"utf8"),target,index.resolver(input,target,compile,true));
                active.delete(input);
                tree.set(input,ts);
                return ts;
            }
            for(const input of inputs)compile(input);
            expect(read("output/"+path+".ts")).toEndWith(tree.get(file)!);
            for(const [input,ts] of tree)await Bun.write(index.target(input),ts);
            await index.writePaths(tree);
            const config=join(out,"tsconfig.json"),json=await Bun.file(config).json();
            const [runtime]=json.compilerOptions.paths["@rc2ts/scalar-int"];
            expect(resolve(out,runtime)).toBe(join(root,"src/scalar-int.ts"));
            const probe=auditProbe(dir,dest,config);
            expect(probe.causes,probe.log).toBe(0);
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},240000);

test("ScalarInt truncation only borrows the bit width and preserves overflow flags",()=>{
    for(const bits of [8,16,24,32,64,128]){
        const size={bits:()=>bits},top=1n<<BigInt(bits),half=top>>1n;
        expect(ScalarInt.truncate_from_int(half-1n,size)).toEqual([half-1n,false]);
        expect(ScalarInt.truncate_from_int(half,size)).toEqual([-half,true]);
        expect(ScalarInt.truncate_from_int(-half,size)).toEqual([-half,false]);
        expect(ScalarInt.truncate_from_int(-half-1n,size)).toEqual([half-1n,true]);
        expect(ScalarInt.truncate_from_uint(top-1n,size)).toEqual([top-1n,false]);
        expect(ScalarInt.truncate_from_uint(top,size)).toEqual([0n,true]);
        expect(ScalarInt.truncate_from_uint(-1n,size)).toEqual([top-1n,true]);
    }
});

const {Flags_for_Pattern,TyCtxt:IrPrint}=impl
class Endpoint implements Const{
    constructor(readonly data:bigint,readonly tag:TyKind,readonly width:number=8,readonly present=true){}
    flags(){return 8}
    outer_exclusive_binder(){return new Binder(3)}
    fmt(f:fmt.Formatter){return f.write_str(String(this.data))}
    kind():ConstKind<Interner>{const cv=this.try_to_value();return cv?{tag:"Value",Value:[cv]}:{tag:"Error",Error:[{}]}}
    try_to_value(){
        const data=this.data,n=this.width;
        return !this.present?null:{
            debug:(f:fmt.Formatter)=>this.fmt(f),
            ty:{kind:()=>this.tag,flags:()=>8,outer_exclusive_binder:()=>new Binder(3)},
            to_leaf(){return {data,size:()=>({bits:()=>n,unsigned_int_max:()=>(1n<<BigInt(n))-1n,signed_int_max:()=>(1n<<BigInt(n-1))-1n})}},
            valtree:{kind(){return {tag:"Leaf" as const,tree:{debug(f:fmt.Formatter){return f.write_str(String(data))}}}}}
        }
    }
}
const range=(end:Const):Pattern=>({v0:{start:new Endpoint(1n,"Uint"),end}});
test("range maxima, nested choices and formatter short circuit",()=>{
    function render(p:Pattern){
        let out="";
        const result=IrPrint.print_debug(p,{write_str(s:string){out+=s;return Ok(undefined)}});
        expect(result.ok).toBe(true);
        expect(Deref_for_Pattern.deref(p)).toBe(p);
        expect(rustc_type_ir_inherent_IntoKind_for_Pattern.kind(p)).toBe(p);
        return out;
    }
    expect(render(2)).toBe("!null");
    expect(render(range(new Endpoint(127n,"Int")))).toBe("1..");
    expect(render(range(new Endpoint(127n,"Uint")))).toBe("1..=127");
    expect(render(range(new Endpoint(255n,"Uint",8,false)))).toBe("1..=255");
    expect(render(range(new Endpoint((1n<<128n)-1n,"Uint",128)))).toBe("1..");
    expect(render(range(new Endpoint(0x10ffffn,"Char",32)))).toBe("1..");
    expect(render(range(new Endpoint(255n,{tag:"Bool",value:{}})))).toBe("1..=255");
    const p:Pattern={v1:[new Pat(range(new Endpoint(10n,"Uint"))),new Pat(2)]};
    expect(render(p)).toBe("(1..=10 | !null)");
    expect(Flags_for_Pattern.flags(2)).toBe(0);
    expect(Flags_for_Pattern.outer_exclusive_binder(p).i).toBe(3);
    const error=Error("write failed");let out="";
    expect(IrPrint.print(p,{write_str(s){out+=s;return s===" | "?Err(error):Ok(undefined)}})).toEqual(Err(error));
    expect(out).toBe("(1..=10 | ");
    expect(()=>Flags_for_Pattern.flags({v1:[]})).toThrow();
});

test("Pattern and FlagComputation run together under JIT and native",()=>{
    const dir=mkdtempSync(join(tmpdir(),"type-pattern-"));
    try{
        for(const f of [path,path+".api",flags+".constant",flags+".values"])expect(auditProbe(dir,join(root,"output",f+".ts")).causes).toBe(0);
        const caller="tests/pattern-printer-aot.ts";
        const {causes,probe,log}=buildProbe(dir,caller);
        expect(causes,log).toBe(0);
        for(const command of [[process.execPath,caller],[probe]]){
            const r=Bun.spawnSync(command,{cwd:root});
            expect(r.exitCode,r.stderr.toString()).toBe(0);
            expect(r.stdout.toString().trim()).toBe("(2.. | !null | 2..=128)2.. 4 2\n134234148 4\n8388608 0\n1048576 6\n36 4\n4 0\n4 2\n256 0\n32768 0\n68157440 0\n268451876 4");
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},180000);
