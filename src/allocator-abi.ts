import type {RecordIndex} from "./record-index";
import {find} from "./query-contract";
import {signature} from "./lint-handler";
import {definition} from "./expansion-bridge";
import {source,requireCode} from "./jit-lanes";
import {numeric,attributes} from "./gcc-symbol-inputs";
import {backendTarget} from "./backend-target";
import {internalSymbol} from "./internal-symbol";
import {checkSimilarity} from "./similarity";
import {matchArms} from "./fragment";
import {read,inside} from "./choice-head";
import {need} from "./traversal-model";

// Derive the mapping from the selected backend, not from target enum order.
function mapping(ctx:RecordIndex,visibility:string){
  const s=definition(ctx.scope,"symbol_visibility_to_gcc","fn","rustc_codegen_gcc::base");
  const {items,uses}=s.source(),d=items.get("symbol_visibility_to_gcc");
  const use=uses.find(t=>t.join("")==="userustc_target::spec::SymbolVisibility;");
  const vis=find(s,"SymbolVisibility");
  need(d&&use&&vis.owner.id==="rustc_target::spec"&&s.find(["gccjit","Visibility"])?.owner.registry==="gccjit-8.0.0","selected visibility conversion");
  const {target}=backendTarget(ctx,vis);
  const a=read(d.row,"pub fn @method(@arg:SymbolVisibility)->gccjit::Visibility{match @arg @@arms}");
  const expected=new Set(["Hidden","Interposable","Protected"]);
  const branches=matchArms(inside(a.arms)).map(arm=>{
    const name=read(arm.pattern,"SymbolVisibility::@name").name[0];
    const tag=read(arm.value,"gccjit::Visibility::@tag").tag[0];
    need(expected.delete(name)&&visibility.includes("    "+tag+","),"unknown or duplicate visibility");
    return "        case SymbolVisibility."+name+": return gccjit.Visibility."+tag+";";
  });
  need(!expected.size,"incomplete visibility conversion");
  const ts=`import {SymbolVisibility} from "${target}";
import * as gccjit from "./allocator.api";
export function ${a.method[0]}(${a.arg[0]}: SymbolVisibility): gccjit.Visibility {
    switch (${a.arg[0]}) {
${branches.join("\n")}
    }
}
`;
  checkSimilarity(s.id,[...use,...d.row].join(" "),ts);
  return {target,spec:ctx.provide(s,"visibility",ts)};
}

export function allocatorMethods(ctx:RecordIndex){
  const s=ctx.scope;
  const def=definition(s,"AllocatorMethod","struct","rustc_ast::expand::allocator");
  for(const id of ["AllocatorTy","NO_ALLOC_SHIM_IS_UNSTABLE","default_fn_name","global_fn_name"])
    need(s.find([id])?.owner===def,"allocator method dependency "+id);
  const body=ctx.load(def);
  need(body&&["interface AllocatorMethod","enum AllocatorTy","const NO_ALLOC_SHIM_IS_UNSTABLE","function global_fn_name","function default_fn_name"].every(k=>body.includes("export "+k)),"translated allocator dependency");
  need(["Option","Some","None","panic"].every(n=>s.prelude(n)&&!s.macro([n])),"allocator prelude");
  return {methods:ctx.link(def),mangler:internalSymbol(ctx)};
}

export function gccAllocatorInputs(ctx:RecordIndex){
  const s=ctx.scope;
  need(s.macro(["bug"])?.owner.id==="rustc_span::macros"&&s.prelude("assert")&&!s.macro(["assert"]),"gcc allocator macros");
  const owner=definition(s,"GccContext","struct","rustc_codegen_gcc");
  signature(owner,"pub struct GccContext{context:Arc<SyncContext>,");
  signature(owner,"struct SyncContext{context:Context<'static>,}");
  signature(owner,"impl Deref for SyncContext{type Target=Context<'static>;fn deref(&self)->&Self::Target{&self.context}}");
  const tcx=find(s,"TyCtxt").owner,session=find(tcx,"Session").owner;
  signature(session,"pub fn default_visibility(&self)->SymbolVisibility");
  signature(session,"pub fn must_emit_unwind_tables(&self)->bool");
  const c=s.find(["Context"])?.owner,lib=c?.parent?.(),fn=lib?.child("function"),l=lib?.child("lvalue"),block=lib?.child("block");
  need(c&&lib&&fn&&l&&block&&lib.registry==="gccjit-8.0.0"&&s.find(["FunctionType"])?.owner===fn&&s.find(["FnAttribute"])?.owner===fn&&
    s.find(["Type"])?.owner===lib.child("types")&&s.find(["ToRValue"])?.owner===lib.child("rvalue"),"gccjit handles");
  requireCode(source(c),"pub fn new_type<'a,T:types::Typeable>(&'a self)->types::Type<'a>");
  requireCode(source(c),"pub fn new_function<'a,S:AsRef<str>>(&'a self,loc:Option<Location<'a>>,kind:FunctionType,return_ty:types::Type<'a>,params:&[Parameter<'a>],name:S,is_variadic:bool,)->Function<'a>");
  requireCode(source(c),"pub fn new_parameter<'a,S:AsRef<str>>(&'a self,loc:Option<Location<'a>>,ty:types::Type<'a>,name:S,)->Parameter<'a>");
  requireCode(source(c),"pub fn new_call<'a>(&'a self,loc:Option<Location<'a>>,func:Function<'a>,args:&[RValue<'a>],)->RValue<'a>");
  requireCode(source(fn),"pub fn add_attribute<'a>(&self,attribute:FnAttribute<'a>)");
  requireCode(source(fn),"pub fn new_block<S:AsRef<str>>(&self,name:S)->Block<'ctx>");
  requireCode(source(lib.child("types")),"#[derive(Copy,Clone,Eq,Hash,PartialEq)]pub struct Type<'ctx>");
  requireCode(source(lib.child("types")),"pub fn make_pointer(self)->Type<'ctx>");
  requireCode(source(lib.child("parameter")),"fn to_rvalue(&self)->RValue<'ctx>");
  requireCode(source(block),"pub fn add_eval<T:ToRValue<'ctx>>(&self,loc:Option<Location<'ctx>>,value:T)");
  requireCode(source(block),"pub fn end_with_void_return(&self,loc:Option<Location<'ctx>>)");
  requireCode(source(block),"pub fn end_with_return<T:ToRValue<'ctx>>(&self,loc:Option<Location<'ctx>>,ret:T)");
  requireCode(source(fn),"pub fn get_param(&self,idx:i32)->Parameter<'ctx>");
  const tags=numeric(l,"Visibility"),attrs=attributes(fn,"FnAttribute");
  need(attrs.includes('{tag:"Visibility";value:Visibility}')&&tags.includes("    Hidden,"),"gcc linkage");
  const {spec,target}=mapping(ctx,tags);
  const api=ctx.provide(s,"api",`import type {SymbolVisibility} from "${target}";
import type {TyCtxt as Symbols} from "rustc_symbol_mangling/v0/@api";
export { type str, type Option, Some, None, panic, assert, bug } from "@rc2ts/compat";
${numeric(fn,"FunctionType")}
${tags}
export type FnAttribute = ${attrs};
export const FnAttribute={Visibility(value:Visibility):FnAttribute{return {tag:"Visibility",value};}};
export interface GccContext{readonly context:Context}
export interface TyCtxt extends Symbols{
    readonly sess:{
        readonly target:{pointer_width:number};
        default_visibility():SymbolVisibility;
        must_emit_unwind_tables():boolean;
    };
}
export interface Type{make_pointer():Type}
export interface RValue{get_type():Type}
export interface ToRValue{to_rvalue():RValue}
export interface Block{
    add_eval(loc:null,v:RValue):void;
    end_with_return(loc:null,v:RValue):void;
    end_with_void_return(loc:null):void;
}
export interface Function{
    add_attribute(attr:FnAttribute):void;
    new_block(name:string):Block;
    get_param(i:number):ToRValue;
}
export interface Context{
    new_type(t:"u16"|"u32"|"u64"|"i8"|"()"):Type;
    new_parameter(loc:null,t:Type,name:string):ToRValue;
    new_function(loc:null,k:FunctionType,t:Type,params:ToRValue[],name:string,variadic:boolean):Function;
    new_call(loc:null,fn:Function,args:RValue[]):RValue;
}
`);
  return {api,spec};
}
