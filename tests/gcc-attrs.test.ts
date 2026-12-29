import {test,expect} from "bun:test";
import {mkdtempSync,rmSync,readFileSync,existsSync} from "node:fs";
import {join,resolve} from "node:path";
import {tmpdir} from "node:os";
import {implFlagRules} from "./bitflags-fixture";
import {flagSource} from "./payload-flag-rules";
import {deriveRegistration} from "./derivation";
import {sourceOptions} from "../src/source-options";
import {hostCfg,rustTokens} from "../src/rust";
import {moduleIndex} from "../src/modules";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";
import {declarations} from "./gcc-declarations";
import {Builder,Item,run} from "./gcc-attrs-aot";
import {get_fn} from "../output/rustc_codegen_gcc/src/callee";
import {from_fn_attrs} from "../output/rustc_codegen_gcc/src/attributes";
import {InlineAttr,CodegenFnAttrFlags,InstructionSetAttr} from "../output/rustc_codegen_gcc/src/attributes.api";
import {Arch} from "../output/rustc_target/src/spec/index";
import {Linkage} from "../output/rustc_attr_ir/src/data_structures.Linkage.enum";
import {CanonAbi,InterruptKind} from "../output/rustc_abi/src/canon_abi";

const root=resolve(import.meta.dir,".."),base="rustc_codegen_gcc/src",compiler=join(root,"compiler"),output=join(root,"output");
const read=(f:string)=>readFileSync(f,"utf8");

test("feature conversion, native ABI and callee paths validate nested Rust inputs on both hosts",async()=>{
    const dir=mkdtempSync(join(tmpdir(),"rc2ts-attrs-"));
    try{
        const flags=join(dir,"flags"),gcc=join(dir,"gccjit"),small=join(dir,"smallvec-1.16.6");
        // Forward the primitive type for deferred impls; both u16 target
        // metadata and u32 function flags are active in this dependency graph.
        const flagRules=implFlagRules.replace("impl_bits!(u8,i8,);","impl_bits!(u8,i8,);impl_bits!(u16,i16,);impl_bits!(u32,i32,);")
            .replace("$name { Self(<$ty","$name $ty { Self(<$ty")
            .replace("macro_rules! __impl_bitflags {",`macro_rules! __impl_bitflags {
            ($name:ident $ty:ty $body:block $contains:block) => { impl $name {
                pub const fn from_bits_retain(bits:$ty)->Self { Self(bits) }
                pub const fn union(self,other:Self)->Self {Self(self.0|other.0)}
                pub const fn empty()->Self $body
                pub const fn contains(&self,other:Self)->bool $contains
            } };`);
        flagSource(flags,flagRules);
        await Bun.write(join(gcc,"Cargo.toml"),'[package]\nname="gccjit"\nversion="8.0.0"\nedition="2021"');
        for(const [k,v] of Object.entries(declarations))await Bun.write(join(gcc,"src",k+".rs"),v);
        await Bun.write(join(small,"Cargo.toml"),'[package]\nname="smallvec"\nversion="1.16.6"\nedition="2021"');
        await Bun.write(join(small,"src/lib.rs"),`pub struct SmallVec<T>(T);
#[macro_export] macro_rules! smallvec {
    () => ($crate::SmallVec::new());
    ($($x:expr),+ $(,)?) => ({let mut vec=$crate::SmallVec::new();$(vec.push($x);)+vec});
}`);
        const {targets}=sourceOptions(["--compiler-targets"]);
        for(const arch of ["arm64","x64"]){
            const db=moduleIndex(compiler,output,hostCfg(arch),await deriveRegistration(dir),"../rust/library",[flags,gcc,small],undefined,undefined,new Map([["CFG_RELEASE","release"]]),targets);
            for(const id of ["attributes","callee"]){
                const file=join(compiler,base,id+".rs"),target=db.target(file),src=read(file);
                const resolver=db.resolver(file,target,dep=>existsSync(db.target(dep))?read(db.target(dep)):undefined,true);
                const gen=(text:string)=>translate(text,target,resolver),code=gen(src);
                expect(read(target)).toEndWith(code);
                expect(similarity(src,code)).toBeGreaterThanOrEqual(.6);
                for(const line of rustTokens(src,true).filter(t=>t.startsWith("//")))expect(code).toContain(line);
                if(id==="attributes"){
                    expect(gen(src.replaceAll("recursively_inline","遞迴"))).toContain("遞迴(cx,");
                    expect(()=>gen(src.replace("InlineAttr::Always","InlineAttr::Hint"))).toThrow();
                }else{
                    expect(gen(src.replaceAll("get_fn","callee"))).toContain("function callee");
                    expect(()=>gen(src.replace("has_infer()","has_escaping_bound_vars()"))).toThrow();
                }
            }
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},240_000);

test("MIR calls, flags and target features preserve order, aliases and weak linkage",()=>{
    const cx=new Builder(CanonAbi.C),t=cx.tcx,md=t.attrs,item=new Item(1,"a");
    const attrs=()=>{
        const fn=cx.declare_func("f"+cx.context.fns.length,cx.type_i32(),[],false);
        from_fn_attrs(cx,fn,item,cx.abi);
        return cx.context.fns.at(-1)!.attrs;
    };
    md.inline=InlineAttr.Always;
    expect(attrs()).toEqual([{tag:"Inline"},{tag:"AlwaysInline"}]);
    t.caller(undefined);t.caller(null);t.caller(item);
    t.other.inline=InlineAttr.Always;
    expect(attrs()).toEqual([{tag:"Inline"}]);
    t.other.inline=InlineAttr.Never;
    t.mir=false;
    expect(attrs()).toEqual([{tag:"Inline"}]);
    md.inline={tag:4,v0:{attr_span:0,reason:null}};
    expect(attrs()).toEqual([{tag:"Inline"},{tag:"AlwaysInline"}]);
    for(const link of [Linkage.WeakAny,Linkage.WeakODR,Linkage.ExternalWeak,Linkage.LinkOnceAny,Linkage.LinkOnceODR]){
        md.linkage=link;
        expect(attrs()).toEqual([]);
    }
    md.inline=InlineAttr.None;
    item.required=true;
    md.linkage=Linkage.Internal;
    expect(attrs()).toEqual([{tag:"Inline"}]);
    md.bits=CodegenFnAttrFlags.NAKED;
    expect(attrs()).toEqual([{tag:"NoInline"}]);
    t.target.arch=Arch.AmdGpu;
    expect(attrs()).toEqual([]);
    t.target.arch=Arch.X86_64;
    md.bits=0;item.required=false;
    md.add("x87");md.add("fhm");md.add("sse4.2");md.add("avx512vbmi2");md.add("🦀");
    md.instruction_set=InstructionSetAttr.ArmT32;
    t.backend_target_features.push("+foo","-bar","soft-float");
    expect(attrs()).toEqual([{tag:"Target",value:"foo,no-bar,fhm,sse4.2,crc32,avx512vbmi2,avx512bw,🦀,thumb-mode"}]);
    t.target.arch=Arch.AArch64;
    expect(attrs()).toEqual([{tag:"Target",value:"+fp16fml"}]);
    expect(t.backend_target_features).toEqual(["+foo","-bar","soft-float"]);
});

test("callee validates inputs, hits the cache and distinguishes definition visibility",()=>{
    const cx=new Builder(CanonAbi.C),t=cx.tcx,item=new Item(0,"x");
    item.args.infer=true;
    expect(()=>get_fn(cx,item)).toThrow();
    item.args.infer=false;item.args.escaping=true;
    expect(()=>get_fn(cx,item)).toThrow();
    item.args.escaping=false;
    expect(t.symbols).toEqual([]);
    const f=get_fn(cx,item);
    expect(get_fn(cx,item)).toBe(f);
    expect(t.symbols).toEqual(["x","x"]);
    expect(cx.queries).toBe(1);
    expect(item.args.calls).toBe(1);
    cx.declare_private_global("collision",cx.type_i32());
    expect(()=>get_fn(cx,new Item(1,"collision"))).toThrow("unreachable");
    let id=2;
    const hidden=(generic:boolean,local:boolean,upstream:number|null=null)=>{
        const next=new Item(id,"item"+id++);
        next.local=local;next.upstream=upstream;next.args.generic=generic;
        get_fn(cx,next);
        return cx.context.fns.at(-1)!.attrs.some(a=>a.tag==="Visibility");
    };
    expect(hidden(false,true)).toBe(false);
    expect(hidden(false,false)).toBe(true);
    t.codegen=false;
    expect(hidden(false,false)).toBe(false);
    expect(hidden(true,true)).toBe(true);
    expect(hidden(true,false,1)).toBe(false);
    expect(hidden(true,false)).toBe(true);
    t.exported=true;
    expect(hidden(true,true)).toBe(false);
    t.reachable=false;
    expect(hidden(true,true)).toBe(true);
    t.sharing=false;
    expect(hidden(true,false,1)).toBe(true);
    t.attrs.inline=InlineAttr.Never;
    expect(hidden(true,false,1)).toBe(false);
});

test("attribute and callee providers are callable together under JIT and Native",()=>{
    const dir=mkdtempSync(join(tmpdir(),"rc2ts-attrs-aot-"));
    try{
        for(const id of ["attributes","callee","attributes.api","gcc_util.features","base.linkage"]){
            const {causes,log}=auditProbe(dir,join(output,base,id+".ts"));expect(causes,log).toBe(0);
        }
        const entry=join(import.meta.dir,"gcc-attrs-aot.ts"),expected=run();
        expect(expected).toContain("x,no-avx,sse4.2,crc32,cx16,no-thumb-mode,general-regs-only");
        expect(expected).toContain("+simd,+rcpc");
        const {probe,causes,log}=buildProbe(dir,entry);
        expect(causes,log).toBe(0);
        for(const cmd of [[process.execPath,entry],[probe]]){
            const result=Bun.spawnSync(cmd,{cwd:dir});
            expect(result.exitCode,result.stderr.toString()).toBe(0);
            expect(result.stdout.toString().trim()).toBe(expected);
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},220_000);
