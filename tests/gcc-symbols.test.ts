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
import {jitInterface} from "./gcc-fixture";
import {Abi,Section,Unit,run} from "./gcc-symbols-aot";
import {FunctionType,GlobalKind,TlsModel,FnAttribute} from "../output/rustc_codegen_gcc/src/declare.api";
import {Arch} from "../output/rustc_target/src/spec/index";

const root=resolve(import.meta.dir,".."),id="rustc_codegen_gcc/src/declare",compiler=join(root,"compiler");
const output=join(root,"output"),file=join(compiler,id+".rs"),target=join(output,id+".ts");
const read=(f:string)=>readFileSync(f,"utf8");
const declarations={
    ...jitInterface,
    lib:jitInterface.lib+`
mod parameter;
pub use context::GlobalKind;
pub use function::{FunctionType,FnAttribute};
pub use lvalue::{VarAttribute,LValue};`,
    parameter:`pub struct Parameter<'ctx>(&'ctx ());
impl<'ctx> ToRValue<'ctx> for Parameter<'ctx>{fn to_rvalue(&self)->RValue<'ctx>{unimplemented!()}}`,
    function:jitInterface.function+`
pub enum FunctionType { Exported, Internal, Extern, AlwaysInline, }
pub enum FnAttribute<'a> { Alias(&'a str), AlwaysInline, Inline, NoInline, Target(&'a str), Used, Visibility(Visibility), Cold, ReturnsTwice, Pure, Const, Weak, NonNull(Vec<std::ffi::c_int>), Section(&'a str), Retain, ArmCmseNonsecureCall, ArmCmseNonsecureEntry, ArmPcs(&'a str), AvrInterrupt, AvrNoblock, AvrSignal, GcnAmdGpuHsaKernel, Msp430Interrupt, NvptxKernel, RiscvInterrupt(&'a str), X86FastCall, X86Interrupt, X86MsAbi, X86Stdcall, X86SysvAbi, X86ThisCall, }
impl<'ctx> Function<'ctx>{
    pub fn new_local<S:AsRef<str>>(&self,loc:Option<Location<'ctx>>,ty:Type<'ctx>,name:S,)->LValue<'ctx> {unimplemented!()}
    pub fn set_indirect_return(&self) {unimplemented!()}
    pub fn set_named_return_value(&self,local:LValue<'ctx>) {unimplemented!()}
    pub fn add_attribute<'a>(&self,attribute:FnAttribute<'a>) {unimplemented!()}
}`,
    context:jitInterface.context+`
pub enum GlobalKind { Exported, Internal, Imported, }
impl<'ctx> Context<'ctx>{
    pub fn new_global<'a,S:AsRef<str>>(&self,loc:Option<Location<'a>>,kind:GlobalKind,ty:Type<'a>,name:S,)->LValue<'a> {unimplemented!()}
    pub fn new_type<'a,T:types::Typeable>(&'a self)->types::Type<'a> {unimplemented!()}
    pub fn new_function<'a,S:AsRef<str>>(&'a self,loc:Option<Location<'a>>,kind:FunctionType,return_ty:types::Type<'a>,params:&[Parameter<'a>],name:S,is_variadic:bool,)->Function<'a> {unimplemented!()}
    pub fn new_parameter<'a,S:AsRef<str>>(&'a self,loc:Option<Location<'a>>,ty:types::Type<'a>,name:S,)->Parameter<'a> {unimplemented!()}
}`,
    types:"#[derive(Copy,Clone,Eq,Hash,PartialEq)]"+jitInterface.types+`
impl<'ctx> Type<'ctx>{
    pub fn make_pointer(self)->Type<'ctx> {unimplemented!()}
}`,
    block:jitInterface.block+`
impl<'ctx> Block<'ctx>{
    pub fn add_eval<T:ToRValue<'ctx>>(&self,loc:Option<Location<'ctx>>,value:T) {unimplemented!()}
    pub fn end_with_void_return(&self,loc:Option<Location<'ctx>>) {unimplemented!()}
    pub fn end_with_return<T:ToRValue<'ctx>>(&self,loc:Option<Location<'ctx>>,ret:T) {unimplemented!()}
}`,
    lvalue:jitInterface.lvalue+`
pub enum VarAttribute<'a> { Alias(&'a str), Common, Retain, Section(&'a str), Used, Visibility(Visibility), Weak, }
pub enum Visibility { Default, Hidden, Internal, Protected, }
pub enum TlsModel { GlobalDynamic, LocalDynamic, InitialExec, LocalExec, None, }
impl<'ctx> LValue<'ctx>{
    pub fn set_tls_model(&self,model:TlsModel) {unimplemented!()}
    pub fn add_attribute(&self,attribute:VarAttribute) {unimplemented!()}
    pub fn get_address(&self,loc:Option<Location<'ctx>>)->RValue<'ctx> {unimplemented!()}
}`,
};
test("retranslate context declarations and nested cfg arguments on both targets",async()=>{
    const dir=mkdtempSync(join(tmpdir(),"rc2ts-declare-"));
    try{
        const flags=join(dir,"flags"),gcc=join(dir,"gccjit");
        const rules=implFlagRules.replace("bits: u8","bits: u16").replace("impl_bits!(u8,i8,);","impl_bits!(u8,i8,);impl_bits!(u16,i16,);");
        for(const [key,s] of Object.entries(flagSources))await Bun.write(join(flags,key),key.endsWith(".rs")?rules:s);
        await Bun.write(join(gcc,"Cargo.toml"),'[package]\nname="gccjit"\nversion="8.0.0"\nedition="2021"');
        for(const [k,v] of Object.entries(declarations))await Bun.write(join(gcc,"src",k+".rs"),v);
        const {targets}=sourceOptions(["--compiler-targets"]);
        for(const arch of ["arm64","x64"]){
            const db=moduleIndex(compiler,output,hostCfg(arch),await deriveRegistration(dir),"../rust/library",[flags,gcc],undefined,undefined,new Map([["CFG_RELEASE","release"]]),targets);
            const resolver=db.resolver(file,target,dep=>read(db.target(dep)),true);
            const gen=(src:string)=>translate(src,target,resolver),src=read(file),code=gen(src);
            expect(read(target)).toEndWith(code);
            expect(similarity(src,code)).toBeGreaterThanOrEqual(.6);
            for(const line of src.match(/\/\/[^\n]+/g)??[])expect(code).toContain(line);
            const changed=gen(src.replaceAll("declare_raw_fn","建立").replaceAll("declare_private_global","private_value")
                .replace('"__gcc_personality_v0"','"測試🦀"'));
            expect(changed).toContain("建立(this,");
            expect(changed).toContain("private_value(name: string");
            expect(changed).toContain("測試🦀");
            expect(changed).not.toContain("set_link_section");
            expect(()=>gen(src.replace("self.type_i32()","self.type_bad()"))).toThrow();
            expect(()=>gen(src.replace("gcc_cconv(self)","other(self)"))).toThrow();
            expect(()=>gen(src.replace("Symbol, bug","Symbol, other"))).toThrow();
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},240_000);

test("symbol names, imported definitions, TLS attributes and private replacement",()=>{
    const cx=new Unit(),target=cx.tcx.sess.target,ty=cx.type_i32();
    expect(cx.get_declared_value("absent")).toBeNull();
    expect(cx.gcc_symbol_name("hello")).toBe("hello");
    expect(cx.symbol_name("\x01符號🦀")).toBe("符號🦀");
    target.is_like_windows=true;
    expect(cx.gcc_symbol_name("\x01\x01f")).toBe("\x01f");
    target.arch=Arch.X86;
    expect(()=>cx.symbol_name("\x01符號🦀")).toThrow("the GCC backend cannot emit the symbol `符號🦀` verbatim on this target");
    target.is_like_windows=false;
    target.is_like_darwin=true;
    expect(()=>cx.symbol_name("\x01x")).toThrow("verbatim");
    const global=cx.declare_global_with_linkage("item",ty,GlobalKind.Imported);
    expect(cx.declare_global("item",ty,GlobalKind.Exported,true,new Section())).toBe(global);
    expect(cx.context.vars).toHaveLength(1);
    expect(cx.context.vars[0].model).toBe(TlsModel.None);
    expect(cx.context.vars[0].attrs).toEqual([]);
    expect(()=>cx.define_global("item",ty,GlobalKind.Internal,false,null)).toThrow("the symbol `item` is defined after a declaration of it");
    const shadow=cx.declare_private_global("item",ty);
    expect(shadow).not.toBe(global);
    expect(cx.declare_global_with_linkage("item",ty,GlobalKind.Imported)).toBe(shadow);
    expect(cx.define_global("item",ty,GlobalKind.Internal,false,null)).toBeNull();
    const thread=cx.define_global("thread",ty,GlobalKind.Exported,true,new Section());
    expect(thread).toBe(cx.context.vars[2]);
    expect(cx.context.vars[2].model).toBe(TlsModel.LocalExec);
    expect(cx.context.vars[2].attrs).toEqual([{tag:"Section",value:"區段🦀"}]);
    cx.declare_unnamed_global(ty);
    cx.declare_unnamed_global(ty);
    expect(cx.context.vars.slice(-2).map(v=>v.name)).toEqual(["global0","global1"]);
});

test("entry, cache hits, parameter indices, indirect return and personality wrapper",()=>{
    const cx=new Unit(),ty=cx.type_void();
    cx.declare_entry_fn("start",ty,FnAttribute.Weak);
    const entry=cx.context.fns[0];
    expect(entry.kind).toBe(FunctionType.Exported);
    expect(entry.attrs).toEqual([FnAttribute.Weak]);
    expect(entry.args.map(p=>p.to_rvalue())).toMatchObject([{name:"param0:i32"},{name:"param1:u8**"}]);
    const f=cx.declare_fn("f",new Abi(true));
    expect(cx.declare_fn("f",new Abi(true))).toBe(f);
    const fn=cx.context.fns[1];
    expect(fn.indirect).toBe(true);
    expect(fn.locals).toHaveLength(1);
    expect(fn.result).toBe(fn.locals[0]);
    expect(cx.on_stack_function_params.get(f)?.has(0)).toBe(true);
    expect(fn.attrs).toEqual([{tag:"X86Stdcall"},FnAttribute.Weak,FnAttribute.Weak]);
    const ext=cx.declare_func("extern",ty,[],true);
    expect(cx.declare_fn("extern",new Abi(true))).toBe(ext);
    expect(cx.context.fns[2].indirect).toBe(true);
    expect(cx.context.fns[2].locals).toHaveLength(0);
    expect(cx.context.fns[2].variadic).toBe(true);
    cx.declare_fn("direct",new Abi(false));
    expect(cx.context.fns[3].indirect).toBe(false);
    const personality=cx.declare_func("test_rust_eh_personality",ty,[ty],false);
    expect(cx.context.fns[5].name).toBe("__gcc_personality_v0");
    expect(cx.context.fns[5].attrs).toEqual([FnAttribute.Weak]);
    expect(cx.declare_func("test_rust_eh_personality",ty,[],true)).toBe(personality);
    expect(cx.context.fns).toHaveLength(6);
    expect(cx.context.lines).toEqual(["__gcc_personality_v0 start","eval test_rust_eh_personality(param0:void)","ret void"]);
});

test("declarations and personality calls agree in JIT and Native",()=>{
    const dir=mkdtempSync(join(tmpdir(),"rc2ts-symbols-"));
    try{
        for(const file of [target,join(output,id+".api.ts")]){
            const {causes,log}=auditProbe(dir,file);expect(causes,log).toBe(0);
        }
        const entry=join(import.meta.dir,"gcc-symbols-aot.ts"),expected=run();
        expect(expected).toContain("/ret void/__gcc_personality_v0 start/ret __rust_eh_personality()");
        const {probe,causes,log}=buildProbe(dir,entry);expect(causes,log).toBe(0);
        for(const cmd of [[process.execPath,entry],[probe]]){
            const result=Bun.spawnSync(cmd,{cwd:dir});
            expect(result.exitCode,result.stderr.toString()).toBe(0);
            expect(result.stdout.toString().trim()).toBe(expected);
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},160_000);
