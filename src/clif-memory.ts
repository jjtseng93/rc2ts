import {clifInstructions} from "./clif-inputs";
import {source,requireCode} from "./jit-lanes";
import type {RecordIndex} from "./record-index";
import {find} from "./query-contract";
import {need} from "./traversal-model";
import {includes} from "./clock-inputs";

// Resolve external operands in the imported Cranelift prelude. The three
// convenience methods are emitted by gen_inst rather than declared as
// independent instructions. Check both the generator and operand formats.
export function clifMemory(ctx:RecordIndex){
    const s=ctx.scope;
    function ir(name:string,kind="struct"){
        const b=s.find([name]);
        need(b?.name===name&&b.kind===kind&&b.owner.registry==="cranelift-codegen-0.138.0","unknown Cranelift input "+name);
        return b.owner;
    }
    const align=find(s,"Align").owner;
    const fx=find(s,"FunctionCx").owner;
    const fe=fx.find(["FunctionBuilder"]);
    need(fe?.owner.registry==="cranelift-frontend-0.138.0"&&fe.kind==="struct","missing frontend");
    requireCode(source(fe.owner),"pub fn ins<'short>(&'short mut self)->FuncInstBuilder<'short,'a>");
    need(includes(fx.source().tokens,"pub(crate) bcx: FunctionBuilder<'clif>,")&&
        includes(fx.source().tokens,"pub(crate) pointer_type: Type,")&&
        includes(align.source().tokens,"pub const fn bytes(self)->u64"),"unlinked pointer type");
    for(const [t,n] of [["StackSlot","u32"],["Value","u32"],["Inst","u32"],["Type","u16"]])
        requireCode(source(ir(t)),"pub struct "+t+"("+n+");");
    requireCode(source(ir("MemFlagsData")),"pub struct MemFlagsData{flags:MachMemFlags,region:PackedOption<AliasRegion>,}");
    const signed=source(ir("Offset32"));
    for(const code of [
        "pub struct Offset32(i32);",
        "pub fn new(x:i32)->Self{Self(x)}",
        "pub fn try_add_i64(self,x:i64)->Option<Self>{let x=i32::try_from(x).ok()?;let ret=self.0.checked_add(x)?;Some(Self::new(ret))}",
        "impl From<Offset32> for i64{fn from(val:Offset32)->i64{i64::from(val.0)}}",
    ])requireCode(signed,code);
    const b=ir("InstBuilder","trait");
    requireCode(source(b),'include!(concat!(env!("OUT_DIR"),"/inst_builder.rs"));');
    const {gen,instructions}=clifInstructions(b);
    requireCode(gen,'gen_one_imm_inst_builder(inst,fmt,"_imm_s",true,None);');
    for(const [op,args,ret] of [["load","Mem: crate::ir::Type","Value"],["store","x: ir::Value","Inst"]]){
        const method="fn stack_"+op+"<T1: Into<ir::immediates::Offset32>>(mut self, pointer_type: crate::ir::Type, "+args+", SS: ir::StackSlot, Offset: T1) -> "+ret;
        requireCode(gen,JSON.stringify(method));
    }
    for(const [name,format,...params] of [
        ["iadd","binary","x:Int","y:Int"],["iconst","unary_imm","N:&imm.imm64"],
        ["stack_addr","stack_addr","SS:&entities.stack_slot","Offset:&imm.offset32"],
        ["load","load","MemFlags:&imm.memflags","p:iAddr","Offset:&imm.offset32"],
        ["store","store","MemFlags:&imm.memflags","x:Mem","p:iAddr","Offset:&imm.offset32"],
    ]){
        const i=requireCode(instructions,'Inst::new("'+name+'",');
        requireCode(instructions.slice(i+1,i+8),',&formats.'+format+',)');
        const from=i+requireCode(instructions.slice(i,i+42),".operands_in(&[");
        let operands=instructions.slice(from,instructions.indexOf("]",from));
        for(const param of params){
            const [key,ty]=param.split(":");
            operands=operands.slice(requireCode(operands,'Operand::new("'+key+'",'+ty+')'));
        }
    }
    ctx.provide(s,"api",`import { Offset32, i64 } from "@rc2ts/ffi";
export { Offset32, i64 };
export { panic, unreachable, type Variant, single } from "@rc2ts/compat";

export type Value=number;
export type StackSlot=number;
export type Type=number;
export type Inst=number;
export interface Align {bytes():bigint;}
export interface MemFlagsData {readonly flags:{readonly bits:number}; readonly region:number|null;}
export interface FunctionCx {
    readonly pointer_type:Type;
    bcx:{ins():InstBuilder};
}
export interface InstBuilder {
    iadd_imm_s(x:Value,y:i64):Value;
    stack_addr(pointer:Type,slot:StackSlot,offset:Offset32|number):Value;
    iconst(ty:Type,value:i64):Value;
    iadd(x:Value,y:Value):Value;
    load(ty:Type,flags:MemFlagsData,p:Value,offset:Offset32):Value;
    stack_load(pointer:Type,ty:Type,slot:StackSlot,offset:Offset32):Value;
    store(flags:MemFlagsData,x:Value,p:Value,offset:Offset32):Inst;
    stack_store(pointer:Type,x:Value,slot:StackSlot,offset:Offset32):Inst;
}
`);
    return ctx.relative(s,"api");
}
