import {definition} from "./expansion-bridge";
import {signature,variantTags} from "./lint-handler";
import {verifyEvent} from "./linked-schema";
import {find,same} from "./query-contract";
import type {RecordIndex,RecordScope} from "./record-index";
import {recordFamily} from "./record-modules";
import {rustTokens} from "./rust";
import {project} from "./temp-projections";
import {need} from "./traversal-model";
import type {Directives} from "./use";

function ffiCalls(ctx:RecordIndex,llvm:RecordScope){
  const ffi=llvm.child("ffi");
  need(ffi,"LLVM C bindings");
  signature(llvm,"pub(crate) use self::ffi::*;");
  signature(ffi,"pub(crate) fn LLVMSetLinkage<'ll>(Global:Value<'ll>,RustLinkage:Linkage);");
  signature(ffi,"pub(crate) fn LLVMSetVisibility<'ll>(Global:Value<'ll>,Viz:Visibility);");
  signature(ffi,"pub(crate) fn LLVMSetDLLStorageClass<'ll>(V:Value<'ll>,C:DLLStorageClass);");
  const enums=[["Linkage","ExternalLinkage",0],["Visibility","Hidden",1],["DLLStorageClass","DllImport",1]] as const;
  const tags=enums.map(([name,variant,n])=>{
    const item=ffi.source().items.get(name);
    need(item?.row[item.start]==="enum"&&item.row.some((v,i,row)=>v===variant&&row[i+1]==="="&&row[i+2]===String(n)&&row[i+3]===","),"LLVM "+variant);
    return "export enum "+name+"{"+variant+"="+n+"}";
  });
  const api=ctx.provide(llvm,"ffi",`export {FunctionDeclaration as Value,LLVMSetLinkage,LLVMSetVisibility,LLVMSetDLLStorageClass} from "@rc2ts/host"
${tags.join("\n")}
`);
  const calls=project(ctx,llvm,"attrs",[
    "pub(crate) fn set_linkage<'ll>(llglobal:Value<'ll>,linkage:Linkage){unsafe{LLVMSetLinkage(llglobal,linkage);}}",
    "pub(crate) fn set_visibility<'ll>(llglobal:Value<'ll>,visibility:Visibility){unsafe{LLVMSetVisibility(llglobal,visibility);}}",
    "pub(crate) fn set_dllimport_storage_class<'ll>(v:Value<'ll>){unsafe{LLVMSetDLLStorageClass(v,DLLStorageClass::DllImport);}}",
  ],`import {Value,Linkage,Visibility,DLLStorageClass,LLVMSetLinkage,LLVMSetVisibility,LLVMSetDLLStorageClass} from "./mod.ffi"
export function set_linkage<ll>(llglobal:Value<ll>,linkage:Linkage){
    LLVMSetLinkage(llglobal,linkage);
}
export function set_visibility<ll>(llglobal:Value<ll>,visibility:Visibility){
    LLVMSetVisibility(llglobal,visibility);
}
export function set_dllimport_storage_class<ll>(v:Value<ll>){
    LLVMSetDLLStorageClass(v,DLLStorageClass.DllImport);
}
`);
  const path=ctx.provide(llvm,"handles",`export {Linkage,Visibility,type Value} from "${api}"
export * from "${calls}"
`);
  return {path};
}

function decoration(ctx:RecordIndex,ssa:RecordScope){
  return project(ctx,ssa,"decorated",[
    `pub fn is_using_dlltool(target: &Target) -> bool {
    target.os == Os::Windows && target.env == Env::Gnu && target.cfg_abi == CfgAbi::Unspecified
}`,
    `pub fn i686_decorated_name(
    dll_import: &DllImport,
    mingw: bool,
    disable_name_mangling: bool,
    force_fully_decorated: bool,
) -> String {
    let name = dll_import.name.as_str();

    let (add_prefix, add_suffix) = match (force_fully_decorated, dll_import.import_name_type) {


        (_, Some(PeImportNameType::NoPrefix)) => (false, true),
        (false, Some(PeImportNameType::Undecorated)) => (false, false),
        _ => (true, true),
    };

    let mut decorated_name = String::with_capacity(name.len() + 6);

    if disable_name_mangling {


        decorated_name.push('\\x01');
    }

    let prefix = if add_prefix && dll_import.symbol_type == DllImportSymbolType::Function {
        match dll_import.calling_convention {
            DllCallingConvention::C | DllCallingConvention::Vectorcall(_) => None,
            DllCallingConvention::Stdcall(_) => (!mingw
                || dll_import.import_name_type == Some(PeImportNameType::Decorated))
            .then_some('_'),
            DllCallingConvention::Fastcall(_) => Some('@'),
        }
    } else if dll_import.symbol_type != DllImportSymbolType::Function && !mingw {

        Some('_')
    } else {
        None
    };
    if let Some(prefix) = prefix {
        decorated_name.push(prefix);
    }

    decorated_name.push_str(name);

    if add_suffix && dll_import.symbol_type == DllImportSymbolType::Function {
        use std::fmt::Write;

        match dll_import.calling_convention {
            DllCallingConvention::C => {}
            DllCallingConvention::Stdcall(arg_list_size)
            | DllCallingConvention::Fastcall(arg_list_size) => {
                write!(&mut decorated_name, "@{arg_list_size}").unwrap();
            }
            DllCallingConvention::Vectorcall(arg_list_size) => {
                write!(&mut decorated_name, "@@{arg_list_size}").unwrap();
            }
        }
    }

    decorated_name
}`,
  ],`import {PeImportNameType,DllCallingConvention,DllImport,DllImportSymbolType,CfgAbi,Env,Os,Target} from "./common.dll"
export function is_using_dlltool(target:Target):boolean{
    return target.os===Os.Windows&&target.env===Env.Gnu&&target.cfg_abi===CfgAbi.Unspecified
}
export function i686_decorated_name(
    dll_import:DllImport,mingw:boolean,disable_name_mangling:boolean,force_fully_decorated:boolean
):string{
    const name=dll_import.name.as_str()
    const [add_prefix,add_suffix]=dll_import.import_name_type===PeImportNameType.NoPrefix
        ?[false,true]:!force_fully_decorated&&dll_import.import_name_type===PeImportNameType.Undecorated
        ?[false,false]:[true,true]
    let decorated_name=""
    if(disable_name_mangling){
        decorated_name+='\\x01'
    }
    let prefix:string|null=null
    if(add_prefix&&dll_import.symbol_type===DllImportSymbolType.Function){
        switch(dll_import.calling_convention.tag){
            case DllCallingConvention.C:case DllCallingConvention.Vectorcall:break
            case DllCallingConvention.Stdcall:
                if(!mingw||dll_import.import_name_type===PeImportNameType.Decorated)prefix='_'
                break
            case DllCallingConvention.Fastcall:prefix='@';break
        }
    }else if(dll_import.symbol_type!==DllImportSymbolType.Function&&!mingw){
        prefix='_'
    }
    if(prefix!==null){
        decorated_name+=prefix
    }
    decorated_name+=name
    if(add_suffix&&dll_import.symbol_type===DllImportSymbolType.Function){
        const convention=dll_import.calling_convention
        switch(convention.tag){
            case DllCallingConvention.C:break
            case DllCallingConvention.Stdcall:case DllCallingConvention.Fastcall:{
                const arg_list_size=convention.v0
                decorated_name+="@"+arg_list_size
                break
            }
            case DllCallingConvention.Vectorcall:{
                const arg_list_size=convention.v0
                decorated_name+="@@"+arg_list_size
                break
            }
        }
    }
    return decorated_name
}
`);
}

export function calleeInputs(ctx:RecordIndex,d:Directives){
  const s=ctx.scope;
  const uses=["rustc_attr_ir::InlineAttr","rustc_codegen_ssa::common","rustc_middle::ty::layout::FnAbiOf","rustc_middle::ty::layout::HasTyCtxt",
    "rustc_middle::ty::layout::HasTypingEnv","rustc_middle::ty","rustc_middle::ty::Instance","rustc_middle::ty::TypeVisitableExt",
    "rustc_target::spec::Arch","rustc_target::spec::Env","tracing::debug","crate::context::CodegenCx","crate::llvm","crate::llvm::Value"];
  need(!d.modules.length&&d.uses.length===uses.length&&d.uses.every((u,i)=>!u.glob&&!u.vis&&!u.extern&&
    u.path.join("::")===uses[i]&&u.local===u.path.at(-1)),"function declaration imports");
  const attrs=definition(s,"InlineAttr","enum","rustc_attr_ir::data_structures");
  const layout=definition(s,"FnAbiOf","trait","rustc_middle::ty::layout");
  for(const key of ["HasTyCtxt","HasTypingEnv"])definition(s,key,"trait",layout.id);
  const inst=definition(s,"Instance","struct","rustc_middle::ty::instance");
  const visit=definition(s,"TypeVisitableExt","trait","rustc_type_ir::visit");
  const cx=definition(s,"CodegenCx","type","rustc_codegen_llvm::context");
  const root=cx.parent?.(),llvm=root?.child("llvm"),lib=root?.child("common");
  need(root&&llvm&&lib,"LLVM crate");
  const ssa=definition(s,"common::i686_decorated_name","fn","rustc_codegen_ssa::common");
  definition(s,"common::is_using_dlltool","fn",ssa.id);
  definition(s,"crate::common::get_dllimport","fn",lib.id);
  definition(s,"Value","struct","rustc_codegen_llvm::llvm::ffi::branded");
  for(const name of ["set_linkage","set_visibility","set_dllimport_storage_class"])definition(s,"llvm::"+name,"fn",llvm.id);
  for(const args of ['"get_fn(instance={:?})",instance','"get_fn({:?}: {:?}) => {}",instance,instance.ty(cx.tcx(),cx.typing_env()),sym','"get_fn: not casting pointer!"'])verifyEvent(s,"debug",rustTokens(args));
  signature(visit,"fn has_infer(&self)->bool");
  signature(visit,"fn has_escaping_bound_vars(&self)->bool");
  signature(layout,"fn fn_abi_of_instance(&self,instance:ty::Instance<'tcx>,extra_args:&'tcx ty::List<Ty<'tcx>>,)->Self::FnAbiOfResult");
  signature(inst,"pub fn upstream_monomorphization(&self,tcx:TyCtxt<'tcx>)->Option<CrateNum>");
  signature(inst,"pub fn ty(&self,tcx:TyCtxt<'tcx>,typing_env:ty::TypingEnv<'tcx>)->Ty<'tcx>");
  signature(inst,"pub fn def_id(self)->DefId");
  signature(inst.parent?.()?.child("generic_args"),"pub fn non_erasable_generics(&self)->impl DoubleEndedIterator<Item=GenericArgKind<'tcx>>");
  signature(cx,"pub(crate) type CodegenCx<'ll,'tcx>=GenericCx<'ll,FullCx<'ll,'tcx>>;");
  signature(cx,"pub instances:RefCell<FxHashMap<Instance<'tcx>,Value<'ll>>>,");
  signature(cx,"impl<'tcx> ty::layout::HasTyCtxt<'tcx> for CodegenCx<'_,'tcx>{#[inline]fn tcx(&self)->TyCtxt<'tcx>{self.tcx}}");
  const decl=root.child("declare");
  signature(decl,"pub(crate) fn get_declared_value(&self,name:&str)->Option<Value<'ll>>");
  signature(decl,"pub(crate) fn declare_fn(&self,name:&str,fn_abi:&FnAbi<'tcx,Ty<'tcx>>,instance:Option<Instance<'tcx>>,)->Value<'ll>");
  signature(root.child("mono_item"),"pub(crate) fn assume_dso_local(&self,llval:llvm::Value<'ll>,is_declaration:bool)->bool");
  const target=find(ssa,"Target"),spec=definition(ssa,"Target","struct","rustc_target::spec");
  for(const name of ["Arch","Env"])same(s,name,find(ssa,name));
  for(const name of ["Arch","Env","CfgAbi","Os"])need(find(ssa,name).owner===spec,"target "+name);
  const store=definition(lib,"DllImport","struct","rustc_crate_store::cstore");
  definition(ssa,"DllImport","struct",store.id);
  for(const key of ["DllCallingConvention","DllImportSymbolType"])definition(ssa,key,"enum",store.id);
  definition(ssa,"PeImportNameType","enum",attrs.id);
  signature(attrs,"pub enum PeImportNameType{Ordinal(u16),Decorated,NoPrefix,Undecorated,}");
  signature(attrs,"pub enum InlineAttr{None,Hint,Always,Never,Force{attr_span:Span,reason:Option<Symbol>,},}");
  signature(store,"pub enum DllCallingConvention{C,Stdcall(usize),Fastcall(usize),Vectorcall(usize),}");
  signature(store,"pub enum DllImportSymbolType{Function,Static,ThreadLocal,}");
  signature(store,"pub struct DllImport{pub name:Symbol,pub import_name_type:Option<PeImportNameType>,pub calling_convention:DllCallingConvention,pub span:Span,pub symbol_type:DllImportSymbolType,pub size:rustc_abi::Size,}");
  signature(store,"pub dll_imports:Vec<DllImport>,");
  signature(inst.parent?.()?.parent?.()?.child("queries"),"query native_library(def_id:DefId)->Option<&'tcx NativeLib>");
  const list=inst.parent?.()?.child("list");
  signature(list,"pub type List<T>=RawList<(),T>;");
  signature(list,"pub fn len(&self)->usize{self.skel.len}");
  signature(list,"pub fn as_slice(&self)->&[T]{self}");
  signature(list,"impl_list_empty!((),());");
  signature(list,"impl<T>RawList<$header_ty,T>{#[inline(always)]pub fn empty<'a>()->&'a RawList<$header_ty,T>{#[repr(align(64))]struct MaxAlign;static EMPTY:ListSkeleton<$header_ty,MaxAlign>=ListSkeleton{header:$header_init,len:0,data:[]};assert!(align_of::<T>()<=align_of::<MaxAlign>());unsafe{&*((&raw const EMPTY)as *const RawList<$header_ty,T>)}}");

  const family=recordFamily(ctx,target),group=family.groups.get(spec);
  need(group&&["Arch","CfgAbi","Env","Os"].every(n=>group.ts.includes("export const "+n+" = {")),"target fields");
  for(const dep of family.full.keys())ctx.link(dep);
  for(const g of family.groups.values())ctx.provide(g.scope,g.key,g.ts,undefined,!!g.directory);
  const {path}=ffiCalls(ctx,llvm);
  const decorated=decoration(ctx,ssa);
  const get=project(ctx,lib,"lookup",[
    `pub(crate) fn get_dllimport<'tcx>(tcx:TyCtxt<'tcx>,id:DefId,name:&str,)->Option<&'tcx DllImport>{
      tcx.native_library(id).and_then(|lib|lib.dll_imports.iter().find(|di|di.name.as_str()==name))
    }`,
  ],`import {DllImport,DefId,TyCtxt,Option,str} from "./common.input"
export function get_dllimport<tcx>(tcx:TyCtxt<tcx>,id:DefId,name:str):Option<DllImport>{
    return tcx.native_library(id).and_then(lib=>lib.dll_imports.iter().find(di=>di.name.as_str()===name))
}
`);
  const dll=ctx.provide(ssa,"dll",`import {Arch,CfgAbi,Env,Os} from "${group.spec}"
export {Arch,CfgAbi,Env,Os}
${variantTags(store,"DllCallingConvention")}
${variantTags(store,"DllImportSymbolType")}
${variantTags(attrs,"PeImportNameType")}
export interface Target {
    arch:Arch;os:Os;env:Env;cfg_abi:CfgAbi
}
type NameType=Exclude<PeImportNameType,PeImportNameType.Ordinal>|{tag:PeImportNameType.Ordinal,v0:number}
type Convention={tag:DllCallingConvention.C,v0:undefined}|{tag:Exclude<DllCallingConvention,DllCallingConvention.C>,v0:bigint}
export interface DllImport {
    name:{as_str():string}
    import_name_type:NameType|null
    calling_convention:Convention
    span:bigint
    symbol_type:DllImportSymbolType
    size:bigint
}
`);
  const input=ctx.provide(lib,"input",`import type {DllImport} from "${dll}"
export type {DllImport}
export type str=string
export type Option<T>=T|null
export interface DefId{
    is_local():boolean
    as_local():object|null
}
export class Borrow<T>{
    constructor(readonly value:T|null){}
    and_then<R>(f:(v:T)=>Option<R>):Option<R>{return this.value===null?null:f(this.value)}
}
export class Slice<T>{
    constructor(readonly data:readonly T[]){}
    iter(){return this}
    find(test:(value:T)=>boolean):Option<T>{return this.data.find(test)??null}
}
export interface NativeLib{dll_imports:Slice<DllImport>;kind:{is_dllimport():boolean}}
export interface TyCtxt<tcx>{native_library(id:DefId):Borrow<NativeLib>}
`);
  return ctx.provide(s,"inputs",`import {InternedList,type FunctionDeclaration as Value} from "@rc2ts/host"
import type {Target} from "${dll}"
import type {DefId,TyCtxt as Libraries} from "${input}"
export {Borrow,Slice,type DefId,type NativeLib} from "${input}"
export {get_dllimport} from "${get}"
export * as common from "${decorated}"
export * from "${dll}"
export * as llvm from "${path}"
export type {Value}
export {debug} from "@rc2ts/host"
export {assert} from "@rc2ts/compat"
export const ty={List:InternedList}
${variantTags(attrs,"InlineAttr")}
type Inline=Exclude<InlineAttr,InlineAttr.Force>|{tag:InlineAttr.Force,attr_span:bigint,reason:string|null}
export interface Instance<tcx>{
    args:{
        has_infer():boolean
        has_escaping_bound_vars():boolean
        non_erasable_generics():{next():{is_some():boolean}}
    }
    def:object
    ty(tcx:TyCtxt<tcx>,typing_env:object):object
    def_id():DefId
    upstream_monomorphization(tcx:TyCtxt<tcx>):number|null
}
export interface TyCtxt<tcx> extends Libraries<tcx>{
    sess:{target:Target,opts:{share_generics():boolean}}
    symbol_name(instance:Instance<tcx>):{name:string}
    codegen_instance_attrs(def:object):{inline:Inline}
    is_unreachable_local_definition(local:object):boolean
    local_crate_exports_generics():boolean
    is_codegened_item(id:DefId):boolean
    is_reachable_non_generic(id:DefId):boolean
}
export interface CodegenCx<ll,tcx,Abi extends object>{
    tcx():TyCtxt<tcx>
    typing_env():object
    instances:{
        borrow():{get(key:Instance<tcx>):Value<ll>|undefined}
        borrow_mut():{insert(key:Instance<tcx>,value:Value<ll>):void}
    }
    use_dll_storage_attrs:boolean
    fn_abi_of_instance(instance:Instance<tcx>,args:InternedList<object>):Abi
    get_declared_value(name:string):Value<ll>|null
    declare_fn(name:string,abi:Abi,instance:Instance<tcx>):Value<ll>
    assume_dso_local(value:Value<ll>,declaration:boolean):boolean
}
`);

}
