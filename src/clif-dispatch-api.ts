import {find,same} from "./query-contract";
import {signature,variantTags} from "./lint-handler";
import {need} from "./traversal-model";
import {source,requireCode} from "./jit-lanes";
import {clifInstructions} from "./clif-inputs";
import {clifAllocations,tableEntries} from "./clif-allocations";
import type {RecordIndex} from "./record-index";

function readOnlyLoads(ctx:RecordIndex){
    const s=ctx.scope,flags=s.find(["MemFlagsData"]),builder=s.find(["InstBuilder"]);
    need(flags?.owner.registry==="cranelift-codegen-0.138.0"&&builder?.owner.registry===flags.owner.registry,"missing memory builder");
    const data=source(flags.owner);
    requireCode(data,"pub const fn trusted()->Self{Self::new().with_notrap().with_aligned(true)}");
    requireCode(data,"pub fn set_readonly(&mut self,enabled:bool){*self=self.with_readonly(enabled);}");
    requireCode(data,"pub const fn with_readonly(mut self,enabled:bool)->Self{self.flags=self.flags.with_readonly(enabled);self}");
    const machine=source(flags.owner.parent?.()?.parent?.()?.child("machinst"));
    for(const check of [
        "const BIT_ALIGNED:u16=1<<0;","const BIT_READONLY:u16=1<<1;",
        "pub const fn with_aligned(self,enabled:bool)->Self{self.with_bit(BIT_ALIGNED,enabled)}",
        "pub const fn with_readonly(self,enabled:bool)->Self{self.with_bit(BIT_READONLY,enabled)}",
    ])requireCode(machine,check);
    const {instructions}=clifInstructions(builder.owner);
    const start=requireCode(instructions,'Inst::new("symbol_value",');
    requireCode(instructions.slice(start+1,start+30),',&formats.unary_global_value,).operands_in(&[Operand::new("GV",&entities.global_value)])');
}

export function clifDispatchInputs(ctx:RecordIndex,resolver:string,entries:Set<string>){
    const s=ctx.scope,fx=find(s,"FunctionCx").owner,ptr=find(s,"Pointer"),v=find(s,"CValue").owner;
    need(ctx.load(ptr.owner)?.includes("export class Pointer {"),"missing translated address operations");
    same(v,"Pointer",ptr);
    same(fx,"TyCtxt",find(s,"TyCtxt"));
    for(const field of [
        "pub(crate) module:&'m mut dyn Module,","pub(crate) tcx:TyCtxt<'tcx>,",
        "pub(crate) constants_cx:ConstantCx,","pub(crate) clif_comments:crate::pretty_clif::CommentWriter,",
        "impl<'tcx> LayoutOfHelpers<'tcx> for FunctionCx<'_, '_, 'tcx>",
    ])signature(fx,field);
    const comments=fx.parent?.()?.child("pretty_clif");
    signature(comments,"pub(crate) fn enabled(&self)->bool");
    signature(comments,"pub(crate) fn add_comment<S:Into<String>+AsRef<str>,E:Into<AnyEntity>>(&mut self,entity:E,comment:S,)");
    const tcx=find(s,"TyCtxt").owner,ty=tcx.parent?.(),sty=ty?.child("sty");
    signature(ty?.child("layout"),"fn layout_of(&self,ty:Ty<'tcx>)->Self::LayoutOfResult");
    signature(ty?.parent?.()?.child("queries"),"query vtable_allocation(key:(Ty<'tcx>,Option<ty::ExistentialTraitRef<'tcx>>))->mir::interpret::AllocId");
    signature(sty,"pub fn is_raw_ptr(self)->bool");
    signature(sty,"pub fn is_ref(self)->bool");
    signature(find(s,"ty::ExistentialTraitRef").owner,"pub type ExistentialTraitRef<'tcx>=ir::ExistentialTraitRef<TyCtxt<'tcx>>;");
    const abi=find(s,"BackendRepr").owner;
    signature(abi,"pub enum BackendRepr{Scalar(Scalar),ScalarPair{a:Scalar,b:Scalar,b_offset:Size,},");
    signature(abi.child("layout")?.child("ty"),"pub fn non_1zst_field<C>(&self,cx:&C)->Option<(FieldIdx,Self)>");
    for(const sig of [
        "pub(crate) fn layout(&self)->TyAndLayout<'tcx>",
        "pub(crate) fn value_field(self,fx:&mut FunctionCx<'_, '_, 'tcx>,field:FieldIdx,)->CValue<'tcx>",
        "pub(crate) fn load_scalar_pair(self,fx:&mut FunctionCx<'_, '_, 'tcx>)->(Value,Value)",
        "pub(crate) fn try_to_ptr(self)->Option<(Pointer,Option<Value>)>",
    ])signature(v,sig);
    readOnlyLoads(ctx);
    const {constant,mutability}=clifAllocations(ctx,resolver);
    const slots=tableEntries(ctx,entries),pointer=ctx.link(ptr.owner),memory=ctx.relative(ptr.owner,"api");
    ctx.provide(s,"api",`import type {Pair} from "@rc2ts/compat";
import type {ConstantCx} from "${constant}";
import type {InstBuilder as Memory, FunctionCx as Context, Value} from "${memory}";
import type {Option} from "@rc2ts/ffi";
import * as ty from "${slots}";
export {ty};
export {Pointer} from "${pointer}";
export type {Value};
export {type Option,expect,unwrap,unwrapRef,MemFlagsData,i32,ScalarEntries as FxHashMap} from "@rc2ts/ffi";
export {type Variant,single} from "@rc2ts/compat";
export {Mutability,MutabilityImpl} from "${mutability}";
export type usize=bigint;
export type AllocId=bigint;
export type DefId={krate:number,index:number};
declare const argument:unique symbol;
export type GenericArg<tcx>={readonly [argument]:tcx};
export interface ExistentialTraitRef<tcx>{readonly def_id:DefId;readonly args:readonly GenericArg<tcx>[];}
export type DataId=number;
export type Vec<T>=T[];
export type GlobalValue=number;
export interface Module {
    declare_anonymous_data(writable:boolean,tls:boolean):{unwrap():DataId};
    declare_data_in_func(id:DataId,func:object):GlobalValue;
}
${variantTags(abi,"BackendRepr")}
export interface Ty<tcx>{
    is_raw_ptr():boolean;
    is_ref():boolean;
}
export interface TyCtxt<tcx>{
    types:{usize:Ty<tcx>};
    vtable_allocation(key:[Ty<tcx>,Option<ExistentialTraitRef<tcx>>]):AllocId;
}
export interface Layout<tcx>{
    ty:Ty<tcx>;
    size:{bytes():bigint};
    backend_repr:BackendRepr;
    non_1zst_field(fx:FunctionCx<tcx>):Option<[number,Layout<tcx>]>;
}
export interface CValue<tcx>{
    layout():Layout<tcx>;
    value_field(fx:FunctionCx<tcx>,idx:number):CValue<tcx>;
    load_scalar_pair(fx:FunctionCx<tcx>):[Value,Value];
    try_to_ptr():Option<Pair<import("${pointer}").Pointer,Option<Value>>>;
}
export interface InstBuilder extends Memory {
    symbol_value(ty:number,gv:GlobalValue):Value;
}
export interface FunctionCx<tcx> extends Context {
    tcx:TyCtxt<tcx>;
    bcx:{func:object,ins():InstBuilder};
    module:Module;
    constants_cx:ConstantCx;
    clif_comments:{enabled():boolean};
    add_comment(id:GlobalValue,text:string):void;
    layout_of(ty:Ty<tcx>):Layout<tcx>;
}
`);
    return {constant,api:ctx.relative(s,"api")};
}
