import {definition} from "./expansion-bridge";
import {signature} from "./lint-handler";
import type {RecordIndex} from "./record-index";
import {project} from "./temp-projections";
import {need} from "./traversal-model";
import type {Directives} from "./use";

export function globalSectionInputs(ctx:RecordIndex,d:Directives){
  const s=ctx.scope;
  const imports=["rustc_abi::Align","rustc_abi::Size","rustc_attr_ir::DebuggerVisualizerType",
    "rustc_codegen_ssa::base::collect_debugger_visualizers_transitive","rustc_codegen_ssa::traits","rustc_hir::def_id::LOCAL_CRATE",
    "rustc_session::config::DebugInfo","rustc_span::bug","rustc_structures::CrateType","crate::builder::Builder",
    "crate::common::CodegenCx","crate::llvm","crate::llvm::Value"];
  need(!d.modules.length&&d.uses.length===imports.length&&d.uses.every((u,i)=>
    !u.vis&&!u.extern&&!!u.glob===(i===4)&&u.path.join("::")===imports[i]&&(i===4||u.local===u.path.at(-1))),"global section imports");
  const kind=definition(s,"DebuggerVisualizerType","enum","rustc_attr_ir::data_structures");
  const visual=ctx.typeImport(s,["DebuggerVisualizerType"]);
  const level=ctx.typeImport(s,["DebugInfo"]);
  const types=ctx.typeImport(s,["CrateType"]);
  const b=definition(s,"Builder","type","rustc_codegen_llvm::builder");
  const cx=definition(s,"CodegenCx","type","rustc_codegen_llvm::context");
  const base=definition(s,"collect_debugger_visualizers_transitive","fn","rustc_codegen_ssa::base");
  const files=definition(base,"DebuggerVisualizerFile","struct","rustc_middle::middle::debugger_visualizer");
  const attr=definition(base,"DebuggerVisualizerType","enum",kind.id);
  const flags=definition(base,"CrateSourceFlags","struct","rustc_crate_store::cstore");
  const tcx=definition(base,"TyCtxt","struct","rustc_middle::ty::context");
  const local=definition(s,"LOCAL_CRATE","const","rustc_span::def_id");
  const abi=definition(s,"Size","struct","rustc_abi");
  const root=cx.parent?.(),llvm=root?.child("llvm");
  need(root&&llvm&&attr===kind&&definition(s,"Align","struct",abi.id)===abi,"section origin");
  need(s.macro(["bug"])?.owner.id==="rustc_span::macros","bug macro");
  signature(kind,"pub enum DebuggerVisualizerType{Natvis,GdbPrettyPrinter,}");
  const crate=definition(s,"CrateType","enum","rustc_structures::crate_type");
  signature(crate,"pub enum CrateType{Executable,Dylib,#[default]Rlib,StaticLib,Cdylib,ProcMacro,Sdylib,}");
  signature(abi,"pub const ONE:Align=Align{pow2:0};");
  signature(abi,"pub fn from_bytes(bytes:impl TryInto<u64>)->Size{let bytes:u64=bytes.try_into().ok().unwrap();Size{raw:bytes}}");
  signature(b,"pub(crate)type Builder<'a,'ll,'tcx>=GenericBuilder<'a,'ll,FullCx<'ll,'tcx>>;");
  signature(b,"fn volatile_load(&mut self,ty:Type<'ll>,ptr:Value<'ll>,align:Align)->Value<'ll>");
  signature(cx,"pub(crate)type CodegenCx<'ll,'tcx>=GenericCx<'ll,FullCx<'ll,'tcx>>;");
  signature(cx,"pub llmod:llvm::Module<'ll>,");
  signature(cx,"pub tcx:TyCtxt<'tcx>,");
  signature(cx,"fn sess(&self)->&Session");
  signature(root.child("type_"),"fn type_i8(&self)->Type<'ll>");
  signature(root.child("type_"),"pub(crate) fn type_byte_array(&self,len:Size)->Type<'ll>");
  signature(root.child("declare"),"pub(crate) fn define_global(&self,name:&str,ty:Type<'ll>)->Option<Value<'ll>>");
  signature(root.child("common"),"pub(crate) fn const_bytes(&self,bytes:&[u8])->Value<'ll>");
  need(definition(base,"LOCAL_CRATE","const",local.id)===local,"mismatched local crate");
  signature(local,"pub const LOCAL_CRATE:CrateNum=CrateNum::ZERO;");
  signature(tcx,"pub fn crate_types(self)->&'tcx[CrateType]");
  const q=tcx.parent?.()?.parent?.()?.child("queries");
  signature(q,"query crate_name(_:CrateNum)->Symbol");
  signature(q,"query crates(_:())->&'tcx [CrateNum]");
  signature(q,"query used_crate_source_flags(_:CrateNum)->CrateSourceFlags");
  signature(q,"query debugger_visualizers(_:CrateNum)->&'tcx Vec<DebuggerVisualizerFile>");
  signature(flags,"pub struct CrateSourceFlags(u8);bitflags::bitflags!{impl CrateSourceFlags:u8{const DYLIB=1<<0;const RLIB=1<<1;const RMETA=1<<2;const SDYLIB_INTERFACE=1<<3;}}");
  signature(files,"#[derive(Clone,Debug,Hash,PartialEq,Eq,PartialOrd,Ord,Encodable,Decodable)]pub struct DebuggerVisualizerFile{pub src:Arc<[u8]>,pub visualizer_type:DebuggerVisualizerType,pub path:Option<PathBuf>,}");
  need(definition(files,"DebuggerVisualizerType","enum",kind.id)===kind&&
    ctx.load(files)?.includes("export class DebuggerVisualizerFile extends Struct"),"debugger visualizer declaration");
  const f=ctx.link(files);
  const ffi=llvm.child("ffi");
  need(ffi,"LLVM ABI");
  signature(llvm,"pub(crate) use self::ffi::*;");
  signature(ffi,"pub(crate) const TRUE:Bool=Bool::TRUE;");
  signature(ffi,"pub(crate) const TRUE:Self=Self{value:1};");
  signature(ffi,"pub(crate) enum UnnamedAddr{No,#[expect(dead_code)]Local,Global,}");
  signature(ffi,"pub(crate) enum Linkage{ExternalLinkage=0,AvailableExternallyLinkage=1,LinkOnceAnyLinkage=2,LinkOnceODRLinkage=3,");
  signature(ffi,"pub(crate) fn LLVMGetNamedGlobal<'ll>(M:Module<'ll>,Name:*const c_char,)->Option<Value<'ll>>;");
  signature(ffi,"pub(crate) safe fn LLVMSetGlobalConstant<'ll>(GlobalVar:Value<'ll>,IsConstant:Bool);");
  signature(ffi,"pub(crate) safe fn LLVMSetUnnamedAddress<'ll>(Global:Value<'ll>,UnnamedAddr:UnnamedAddr);");
  signature(ffi,"pub(crate) fn LLVMSetAlignment<'ll>(Global:Value<'ll>,Bytes:c_uint);");
  signature(ffi,"pub(crate) fn LLVMSetSection<'ll>(Global:Value<'ll>,Section:*const c_char);");
  signature(ffi,"pub(crate) fn LLVMSetInitializer<'ll>(GlobalVar:Value<'ll>,ConstantVal:Value<'ll>);");
  signature(ffi,"pub(crate) fn LLVMSetLinkage<'ll>(Global:Value<'ll>,RustLinkage:Linkage);");
  signature(ffi,"pub(crate) fn LLVMGlobalGetValueType<'ll>(Global:Value<'ll>)->Type<'ll>;");
  signature(ffi,"pub(crate) fn LLVMTypeOf<'ll>(Val:Value<'ll>)->Type<'ll>;");
  const globals=ctx.provide(llvm,"global",`import {GlobalBindings} from "@rc2ts/host";
export {GlobalValue as Value} from "@rc2ts/host";
export {assert_eq} from "@rc2ts/compat";
export enum UnnamedAddr{No,Local,Global}
export enum Linkage{LinkOnceODRLinkage=3}
export const TRUE=true;
export const {LLVMSetGlobalConstant,LLVMSetSection,LLVMSetInitializer,LLVMTypeOf,LLVMSetLinkage,LLVMSetUnnamedAddress,
    LLVMGetNamedGlobal,LLVMGlobalGetValueType,LLVMSetAlignment}=GlobalBindings;
`);
  const setters=project(ctx,llvm,"setters",[
    `pub(crate) fn set_unnamed_address<'ll>(global: Value<'ll>, unnamed: UnnamedAddr) {
    LLVMSetUnnamedAddress(global, unnamed);
}`,
    `pub(crate) fn set_section<'ll>(llglobal: Value<'ll>, section_name: &CStr) {
    unsafe {
        LLVMSetSection(llglobal, section_name.as_ptr());
    }
}`,
    `pub(crate) fn set_initializer<'ll>(llglobal: Value<'ll>, constant_val: Value<'ll>) {
    unsafe {
        assert_eq!(
            crate::llvm::LLVMGlobalGetValueType(llglobal),
            crate::llvm::LLVMTypeOf(constant_val)
        );
    }
    unsafe {
        LLVMSetInitializer(llglobal, constant_val);
    }
}`,
    `pub(crate) fn set_linkage<'ll>(llglobal: Value<'ll>, linkage: Linkage) {
    unsafe {
        LLVMSetLinkage(llglobal, linkage);
    }
}`,
  ],`import * as llvm from "./mod.global"
export function set_unnamed_address<ll>(global:llvm.Value<ll>,unnamed:llvm.UnnamedAddr){
    llvm.LLVMSetUnnamedAddress(global,unnamed)
}
export function set_section<ll>(llglobal:llvm.Value<ll>,section_name:string){
    llvm.LLVMSetSection(llglobal,section_name)
}
export function set_initializer<ll>(llglobal:llvm.Value<ll>,constant_val:Uint8Array){
    llvm.assert_eq(llvm.LLVMGlobalGetValueType(llglobal),llvm.LLVMTypeOf(constant_val))
    llvm.LLVMSetInitializer(llglobal,constant_val)
}
export function set_linkage<ll>(llglobal:llvm.Value<ll>,linkage:llvm.Linkage){
    llvm.LLVMSetLinkage(llglobal,linkage)
}
`);
  const handles=ctx.provide(llvm,"globalApi",`export * from "${globals}"
export * from "${setters}"
`);
  const catalog=ctx.provide(base,"types",`import {DebuggerVisualizerFile} from "${f}"
import {DebuggerVisualizerType} from "${visual}"
import {CrateType} from "${types}"
export {DebuggerVisualizerFile,DebuggerVisualizerType,CrateType}
export const LOCAL_CRATE=0
export class CrateSourceFlags{
    static get DYLIB(){return 1}
    static get RLIB(){return 2}
    static get RMETA(){return 4}
    static get SDYLIB_INTERFACE(){return 8}
    constructor(readonly bits:number){}
    intersects(other:number){return (this.bits&other)!==0}
}
export interface TyCtxt{
    crate_types():readonly CrateType[]
    crate_name(crate:number):string
    crates():number[]
    used_crate_source_flags(crate:number):CrateSourceFlags
    debugger_visualizers(crate:number):DebuggerVisualizerFile[]
}
export type BTreeSet<T>=readonly T[]
function compare(a:DebuggerVisualizerFile,b:DebuggerVisualizerFile){
    const bytes=Buffer.compare(a.src,b.src)
    if(bytes!==0)return bytes
    if(a.visualizer_type!==b.visualizer_type)return a.visualizer_type-b.visualizer_type
    return a.path===null?b.path===null?0:-1:b.path===null?1:a.path.cmp(b.path)
}
// Both filter callbacks borrow these sequences at once. Distinct method
// names preserve the element types across Bun Native closure analysis.
export const BTreeSet={
    iter<T>(items:T[]){
        return {chain(last:T[]){
            return {filter_items(keep:(v:T)=>boolean){
                return {cloned(copy:(v:T)=>T){
                    const out:T[]=[]
                    for(const item of items)if(keep(item))out.push(copy(item))
                    for(const item of last)if(keep(item))out.push(copy(item))
                    return out
                }}
            }}
        }}
    },
    clone(v:DebuggerVisualizerFile){
        return v.path===null?v.path_erased():DebuggerVisualizerFile.new(v.src,v.visualizer_type,v.path.clone())
    },
    collect(items:DebuggerVisualizerFile[]){
        items.sort(compare)
        const unique:DebuggerVisualizerFile[]=[]
        for(const item of items){
            if(!unique.length||compare(item,unique.at(-1)!)!==0)unique.push(item)
        }
        return unique
    }
}
export function iter<T>(items:T[]){
    return {filter(keep:(v:T)=>boolean){
        return {flat_map<U>(map:(v:T)=>U[]){
            const out:U[]=[]
            for(let i=0;i<items.length;i++){
                const item=items[i|0]
                if(keep(item))for(const x of map(item))out.push(x)
            }
            return out
        }}
    }}
}
`);
  const collect=project(ctx,base,"visualizers",[`pub fn collect_debugger_visualizers_transitive(
    tcx: TyCtxt<'_>,
    visualizer_type: DebuggerVisualizerType,
) -> BTreeSet<DebuggerVisualizerFile> {
    tcx.debugger_visualizers(LOCAL_CRATE)
        .iter()
        .chain(
            tcx.crates(())
                .iter()
                .filter(|&cnum| {
                    tcx.used_crate_source_flags(*cnum)
                        .intersects(CrateSourceFlags::RMETA | CrateSourceFlags::RLIB)
                })
                .flat_map(|&cnum| tcx.debugger_visualizers(cnum)),
        )
        .filter(|visualizer| visualizer.visualizer_type == visualizer_type)
        .cloned()
        .collect::<BTreeSet<_>>()
}`],`import {TyCtxt,DebuggerVisualizerType,BTreeSet,DebuggerVisualizerFile,LOCAL_CRATE,CrateSourceFlags,iter} from "./base.types"
export function collect_debugger_visualizers_transitive(
    tcx:TyCtxt,
    visualizer_type:DebuggerVisualizerType,
):BTreeSet<DebuggerVisualizerFile>{
    return BTreeSet.collect(BTreeSet.iter(tcx.debugger_visualizers(LOCAL_CRATE)).chain(
        iter(tcx.crates()).filter(cnum=>tcx.used_crate_source_flags(cnum)
            .intersects(CrateSourceFlags.RMETA|CrateSourceFlags.RLIB))
            .flat_map(cnum=>tcx.debugger_visualizers(cnum))
    ).filter_items(visualizer=>visualizer.visualizer_type===visualizer_type).cloned(BTreeSet.clone))
}
`);
  return ctx.provide(s,"inputs",`import * as llvm from "${handles}"
import type {TyCtxt} from "${catalog}"
import type {GlobalModule} from "@rc2ts/host";
import {DebugInfo} from "${level}"
export {llvm,DebugInfo}
export {ByteBuffer as Vec} from "@rc2ts/host";
export {bug} from "@rc2ts/compat";
export {type Value} from "${handles}"
export * from "${catalog}"
export {collect_debugger_visualizers_transitive} from "${collect}"
export {Align,Size} from "@rc2ts/host";
export interface CodegenCx<ll=unknown>{
    readonly tcx:TyCtxt
    readonly llmod:GlobalModule
    type_byte_array(len:number):number
    define_global(name:string,ty:number):llvm.Value<ll>|null
    const_bytes(bytes:Uint8Array):Uint8Array
    sess():{opts:{debuginfo:DebugInfo},target:{emit_debug_gdb_scripts:boolean}}
}
export interface Builder extends CodegenCx{
    type_i8():string
    volatile_load(ty:string,ptr:llvm.Value,align:number):void
}
`);
}
