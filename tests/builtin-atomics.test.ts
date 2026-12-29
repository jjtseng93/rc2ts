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
import {Recorder,lower,run} from "./builtin-atomics-aot";
import {AtomicRmwBinOp as Op} from "../output/rustc_codegen_gcc/src/atomics.api";
import {Arch} from "../output/rustc_target/src/spec/index";
import {Interner} from "../output/rustc_span/src/symbol.interner";
import {SessionGlobals,SESSION_GLOBALS} from "../src/text-symbol";

const root=resolve(import.meta.dir,".."),id="rustc_codegen_gcc/src/atomics",compiler=join(root,"compiler");
const output=join(root,"output"),file=join(compiler,id+".rs"),target=join(output,id+".ts");
const read=(f:string)=>readFileSync(f,"utf8");
const jitInterface={
    lib:`mod block; mod context; mod function; mod types; mod rvalue;
pub use block::{BinaryOp, ComparisonOp, UnaryOp, Block};
pub use context::Context;
pub use function::Function;
pub use types::Type;
pub use rvalue::{RValue, ToRValue};`,
    types:`pub struct Type<'ctx>(&'ctx ());`,
    context:`pub struct Context<'ctx>(&'ctx ());
impl<'ctx> Context<'ctx>{
    pub fn get_builtin_function<'a,S:AsRef<str>>(&'a self,name:S)->Function<'a> {unimplemented!()}
    pub fn new_rvalue_zero<'a>(&'a self,ty:types::Type<'a>)->RValue<'a> {unimplemented!()}
    pub fn new_cast<'a,T:ToRValue<'a>>(&'a self,loc:Option<Location<'a>>,value:T,dest_type:types::Type<'a>,)->RValue<'a> {unimplemented!()}
    pub fn new_binary_op<'a,L:ToRValue<'a>,R:ToRValue<'a>>(&'a self,loc:Option<Location<'a>>,op:BinaryOp,ty:types::Type<'a>,left:L,right:R,)->RValue<'a> {unimplemented!()}
    pub fn new_unary_op<'a,T:ToRValue<'a>>(&'a self,loc:Option<Location<'a>>,op:UnaryOp,ty:types::Type<'a>,target:T,)->RValue<'a> {unimplemented!()}
    pub fn new_comparison<'a,L:ToRValue<'a>,R:ToRValue<'a>>(&'a self,loc:Option<Location<'a>>,op:ComparisonOp,left:L,right:R,)->RValue<'a> {unimplemented!()}
    pub fn new_call<'a>(&'a self,loc:Option<Location<'a>>,func:Function<'a>,args:&[RValue<'a>],)->RValue<'a> {unimplemented!()}
}`,
    function:`pub struct Function<'ctx>(&'ctx ());
impl<'ctx> Function<'ctx>{
    pub fn get_param(&self,idx:i32)->Parameter<'ctx> {unimplemented!()}
    pub fn new_block<S:AsRef<str>>(&self,name:S)->Block<'ctx> {unimplemented!()}
}`,
    rvalue:`pub struct RValue<'ctx>(&'ctx ());
pub trait ToRValue<'ctx>{fn to_rvalue(&self)->RValue<'ctx>;}
impl<'ctx> RValue<'ctx>{
    pub fn get_type(&self)->Type<'ctx> {unimplemented!()}
}`,
    block:`pub struct Block<'ctx>(&'ctx ());
pub enum BinaryOp { Plus, Minus, Mult, Divide, Modulo, BitwiseAnd, BitwiseXor, BitwiseOr, LogicalAnd, LogicalOr, LShift, RShift, }
pub enum ComparisonOp { Equals, NotEquals, LessThan, LessThanEquals, GreaterThan, GreaterThanEquals, }
pub enum UnaryOp { Minus, BitwiseNegate, LogicalNegate, Abs, }
impl<'ctx> Block<'ctx>{
    pub fn add_assignment<L:ToLValue<'ctx>,R:ToRValue<'ctx>>(&self,loc:Option<Location<'ctx>>,assign_target:L,value:R,) {unimplemented!()}
    pub fn end_with_jump(&self,loc:Option<Location<'ctx>>,target:Block<'ctx>) {unimplemented!()}
    pub fn end_with_conditional<T:ToRValue<'ctx>>(&self,loc:Option<Location<'ctx>>,cond:T,on_true:Block<'ctx>,on_false:Block<'ctx>,) {unimplemented!()}
}`,
};
test("retranslate methods against registered operation and method declarations",async()=>{
    const dir=mkdtempSync(join(tmpdir(),"rc2ts-atomic-"));
    try{
        const flags=join(dir,"flags"),gcc=join(dir,"gccjit");
        const rules=implFlagRules.replace("bits: u8","bits: u16").replace("impl_bits!(u8,i8,);","impl_bits!(u8,i8,);impl_bits!(u16,i16,);");
        for(const [key,s] of Object.entries(flagSources))await Bun.write(join(flags,key),key.endsWith(".rs")?rules:s);
        await Bun.write(join(gcc,"Cargo.toml"),'[package]\nname="gccjit"\nversion="8.0.0"\nedition="2021"');
        for(const [k,v] of Object.entries(jitInterface))await Bun.write(join(gcc,"src",k+".rs"),v);
        const {targets}=sourceOptions(["--compiler-targets"]);
        for(const arch of ["arm64","x64"]){
            const db=moduleIndex(compiler,output,hostCfg(arch),await deriveRegistration(dir),"../rust/library",[flags,gcc],undefined,undefined,new Map([["CFG_RELEASE","release"]]),targets);
            const resolver=db.resolver(file,target,dep=>read(db.target(dep)),true);
            const gen=(src:string)=>translate(src,target,resolver),src=read(file),code=gen(src);
            expect(read(target)).toEndWith(code);
            expect(similarity(src,code)).toBeGreaterThanOrEqual(.6);
            for(const line of src.match(/\/\/[^\n]+/g)??[])expect(code).toContain(line);
            const changed=gen(src.replaceAll("sync_atomic_load","load_old").replaceAll("previous","舊值")
                .replace('"add"','"😀"').replace('"cmpxchg16b"','"🐈"'));
            for(const token of ["load_old(","舊值","😀","🐈"])expect(changed).toContain(token);
            expect(()=>gen(src.replace("AtomicAdd =>","AtomicSub =>"))).toThrow();
            expect(()=>gen(src.replace("new_value(self","other(self"))).toThrow();
            expect(()=>gen(src.replace("UnaryOp};","Other};"))).toThrow();
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},240_000);

test("target feature gate short-circuits before interning and preserves session identity",()=>{
    const b=new Recorder();
    expect(b.use_sync_atomics(8n)).toBe(false);
    b.supports_128bit_integers=false;
    expect(b.use_sync_atomics(16n)).toBe(false);
    b.supports_128bit_integers=true;
    b.arch=Arch.AArch64;
    expect(b.use_sync_atomics(16n)).toBe(true);
    b.arch=Arch.Arm;
    expect(b.use_sync_atomics(16n)).toBe(false);
    expect(b.lookups).toEqual([]);
    b.arch=Arch.X86_64;
    using globals=SESSION_GLOBALS.enter(SessionGlobals.new(0,[],null,Interner));
    expect(b.use_sync_atomics(16n)).toBe(false);
    b.features.add("cmpxchg16b");
    expect(b.use_sync_atomics(16n)).toBe(true);
    expect(b.lookups).toEqual(["cmpxchg16b","cmpxchg16b"]);
});

test("all operations preserve signedness, operand order, assignment and CAS retry edges",()=>{
    const load=new Recorder();
    expect(lower(load,"load")).toBe("i128(%0)");
    expect(load.context.lines).toEqual(["42:entry %0=__sync_val_compare_and_swap_16(ptr(dst),u128(zero),u128(zero))"]);
    const swap=new Recorder();
    expect(lower(swap,"cas")).toBe("i128(%1),%2");
    expect(swap.context.lines).toEqual(["42:entry %0=cmp","42:entry %1=__sync_val_compare_and_swap_16(ptr(dst),u128(%0),u128(值🦀))","42:entry %2=i128(%1)==%0"]);
    for(const [op,name] of [[Op.AtomicAdd,"add"],[Op.AtomicSub,"sub"],[Op.AtomicOr,"or"],[Op.AtomicAnd,"and"],[Op.AtomicXor,"xor"]] as const){
        const b=new Recorder();
        expect(lower(b,op)).toBe("i128(__sync_fetch_and_"+name+"_16(ptr(dst),u128(值🦀)))");
        expect(b.context.lines).toEqual([]);
    }
    const loop="sync_compare_and_swap_loop",label="42:"+loop+" ";
    for(const [op,value] of [
        ["store","u128(值🦀)"],[Op.AtomicXchg,"u128(值🦀)"],[Op.AtomicNand,"~(%0&u128(值🦀))"],
        [Op.AtomicMax,"(i128(%0)>=i128(值🦀)?%0:u128(值🦀))"],[Op.AtomicMin,"(i128(%0)<=i128(值🦀)?%0:u128(值🦀))"],
        [Op.AtomicUMax,"(u128(%0)>=u128(值🦀)?%0:u128(值🦀))"],[Op.AtomicUMin,"(u128(%0)<=u128(值🦀)?%0:u128(值🦀))"],
    ] as const){
        const b=new Recorder();
        expect(lower(b,op)).toBe(op==="store"?"":"i128(%0)");
        expect(b.context.lines).toEqual(["42:entry %0=zero","42:entry goto "+loop,
            label+"%1=__sync_val_compare_and_swap_16(ptr(dst),u128(%0),u128("+value+"))",
            label+"%2=u128(%1)==%0",label+"%0=u128(%1)",label+"%2?after_"+loop+":"+loop]);
        lower(b,"load");
        expect(b.context.lines.at(-1)).toStartWith("42:after_"+loop+" %3=");
    }
});

test("all four closure forms in the same JIT and Native caller",()=>{
    const dir=mkdtempSync(join(tmpdir(),"rc2ts-sync-"));
    try{
        for(const f of [target,join(output,id+".api.ts")]){
            const {causes,log}=auditProbe(dir,f);
            expect(causes,log).toBe(0);
        }
        const entry=join(import.meta.dir,"builtin-atomics-aot.ts");
        const {probe,causes,log}=buildProbe(dir,entry);
        expect(causes,log).toBe(0);
        for(const cmd of [[process.execPath,entry],[probe]]){
            const result=Bun.spawnSync(cmd,{cwd:dir});
            expect(result.exitCode,result.stderr.toString()).toBe(0);
            expect(result.stdout.toString().trim()).toBe(run());
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},160_000);
