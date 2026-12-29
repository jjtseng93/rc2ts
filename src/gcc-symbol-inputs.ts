import type {RecordIndex,RecordScope} from "./record-index";
import {find,same} from "./query-contract";
import {signature} from "./lint-handler";
import {need} from "./traversal-model";
import {source,requireCode} from "./jit-lanes";
import {parts} from "./item-syntax";
import {typeName} from "./record-fields";
import {groupEnd} from "./rust";
import {unitEnum} from "./unit-enum";
import {gccHandles} from "./gcc-builder";
import {backendTarget} from "./backend-target";
import {bind} from "./choice-head";

// Derive the native handle and attribute discriminants from the package
// selected by Cargo.lock. Payloads are passed to gccjit without coercion.
function variants(s:RecordScope,id:string,params=""){
  const row=source(s),start=requireCode(row,"pub enum "+id+params+" {");
  return parts(row.slice(start,groupEnd(row,start-1)-1));
}
export function numeric(s:RecordScope,id:string){
  return unitEnum(id,variants(s,id).map(v=>{
    need(v.length===1,"numeric attribute "+id);
    return {name:typeName(v[0]),docs:[]};
  }));
}
export function attributes(s:RecordScope,id:string){
  const unit:string[]=[],payload:string[]=[];
  for(const row of variants(s,id,"<'a>")){
    const tag=JSON.stringify(typeName(row[0]));
    if(row.length===1){unit.push(tag);continue;}
    const type=bind(row,"@id(&'a str)")?"string":bind(row,"@id(Visibility)")?"Visibility":
      bind(row,"@id(Vec<std::ffi::c_int>)")?"readonly number[]":undefined;
    need(type,"unknown attribute field");
    payload.push("{tag:"+tag+";value:"+type+"}");
  }
  return ["{tag:"+unit.join("|")+"}",...payload].join(" | ");
}

function handles(s:RecordScope){
  const {lib,block,c,fn}=gccHandles(s),l=lib.child("lvalue"),tp=lib.child("types");
  need(l&&tp&&s.find(["Function"])?.owner===fn&&s.find(["LValue"])?.owner===l,"gccjit declarations");
  requireCode(source(c),"pub fn new_global<'a,S:AsRef<str>>(&self,loc:Option<Location<'a>>,kind:GlobalKind,ty:Type<'a>,name:S,)->LValue<'a>");
  requireCode(source(c),"pub fn new_type<'a,T:types::Typeable>(&'a self)->types::Type<'a>");
  requireCode(source(c),"pub fn new_function<'a,S:AsRef<str>>(&'a self,loc:Option<Location<'a>>,kind:FunctionType,return_ty:types::Type<'a>,params:&[Parameter<'a>],name:S,is_variadic:bool,)->Function<'a>");
  requireCode(source(c),"pub fn new_parameter<'a,S:AsRef<str>>(&'a self,loc:Option<Location<'a>>,ty:types::Type<'a>,name:S,)->Parameter<'a>");
  requireCode(source(c),"pub fn new_call<'a>(&'a self,loc:Option<Location<'a>>,func:Function<'a>,args:&[RValue<'a>],)->RValue<'a>");
  requireCode(source(fn),"pub fn new_local<S:AsRef<str>>(&self,loc:Option<Location<'ctx>>,ty:Type<'ctx>,name:S,)->LValue<'ctx>");
  requireCode(source(fn),"pub fn set_indirect_return(&self)");
  requireCode(source(fn),"pub fn set_named_return_value(&self,local:LValue<'ctx>)");
  requireCode(source(fn),"pub fn add_attribute<'a>(&self,attribute:FnAttribute<'a>)");
  requireCode(source(fn),"pub fn new_block<S:AsRef<str>>(&self,name:S)->Block<'ctx>");
  requireCode(source(fn),"Const,Weak,NonNull(");
  requireCode(source(l),"Section(&'a str),");
  requireCode(source(l),"pub fn set_tls_model(&self,model:TlsModel)");
  requireCode(source(l),"pub fn add_attribute(&self,attribute:VarAttribute)");
  requireCode(source(l),"pub fn get_address(&self,loc:Option<Location<'ctx>>)->RValue<'ctx>");
  requireCode(source(tp),"#[derive(Copy,Clone,Eq,Hash,PartialEq)]pub struct Type<'ctx>");
  requireCode(source(tp),"pub fn make_pointer(self)->Type<'ctx>");
  requireCode(source(lib.child("parameter")),"fn to_rvalue(&self)->RValue<'ctx>");
  requireCode(source(block),"pub fn add_eval<T:ToRValue<'ctx>>(&self,loc:Option<Location<'ctx>>,value:T)");
  requireCode(source(block),"pub fn end_with_void_return(&self,loc:Option<Location<'ctx>>)");
  requireCode(source(block),"pub fn end_with_return<T:ToRValue<'ctx>>(&self,loc:Option<Location<'ctx>>,ret:T)");
  return [numeric(c,"GlobalKind"),numeric(fn,"FunctionType"),numeric(l,"TlsModel"),numeric(l,"Visibility"),
    "export type FnAttribute<gcc> = "+attributes(fn,"FnAttribute")+";",
    "export type VarAttribute = "+attributes(l,"VarAttribute")+";"].join("\n");
}

function compiler(s:RecordScope){
  const cx=find(s,"CodegenCx").owner,abi=find(s,"FnAbiGccExt").owner,ty=find(cx,"TyCtxt").owner;
  const types=cx.parent?.()?.child("type_");
  signature(cx,"pub context:&'gcc Context<'gcc>,");
  signature(cx,"pub linkage:Cell<FunctionType>,");
  signature(cx,"pub tls_model:gccjit::TlsModel,");
  signature(cx,"pub functions:RefCell<FxHashMap<String,Function<'gcc>>>,");
  signature(cx,"pub globals:RefCell<FxHashMap<String,NamedGlobal<'gcc>>>,");
  signature(cx,"pub on_stack_function_params:RefCell<FxHashMap<Function<'gcc>,FxHashSet<usize>>>,");
  signature(cx,"pub functions_with_indirect_return:RefCell<FxHashMap<Function<'gcc>,LValue<'gcc>>>,");
  signature(cx,"pub fn generate_local_symbol_name(&self,prefix:&str)->String");
  signature(types,"pub fn type_void(&self)->Type<'gcc>");
  signature(types,"fn type_i32(&self)->Type<'gcc>");
  signature(abi,"fn gcc_type(&self,cx:&CodegenCx<'gcc,'tcx>)->FnAbiGcc<'gcc>;");
  signature(abi,"fn gcc_cconv(&self,cx:&CodegenCx<'gcc,'tcx>)->Option<FnAttribute<'gcc>>;");
  for(const field of ["return_type:Type<'gcc>","arguments_type:Vec<Type<'gcc>>","is_c_variadic:bool",
    "on_stack_param_indices:FxHashSet<usize>","fn_attributes:Vec<FnAttribute<'gcc>>","has_indirect_return:bool"])
    signature(abi,"pub "+field+",");
  signature(ty,"pub sess:&'tcx Session,");
  signature(ty,"pub fn dcx(self)->DiagCtxtHandle<'tcx>");
  signature(find(ty,"DiagCtxtHandle").owner,"pub fn fatal(self,msg:impl Into<DiagMessage>)->!");
  signature(ty.parent?.(),"pub struct SymbolName<'tcx>{pub name:&'tcx str,}");
  signature(ty.parent?.()?.parent?.()?.child("queries"),"query symbol_name(key:ty::Instance<'tcx>)->ty::SymbolName<'tcx>");
  signature(find(s,"Symbol").owner,"pub fn as_str(&self)->&str");
  same(abi,"FnAbi",find(s,"FnAbi"));
  const t=find(s,"Arch").owner;
  same(find(ty,"Session").owner,"Target",find(t,"Target"));
  signature(t,"pub is_like_darwin:bool");
  signature(t,"pub is_like_windows:bool");
}

export function gccSymbolInputs(ctx:RecordIndex){
  const s=ctx.scope;
  need(s.macro(["bug"])?.owner.id==="rustc_span::macros"&&s.prelude("Option")&&s.prelude("None")&&s.prelude("Some"),"declaration prelude");
  compiler(s);
  const tags=handles(s),{target,architectures}=backendTarget(ctx,find(s,"Arch"));
  need(architectures.has("X86"),"missing x86 target");
  const api=ctx.provide(s,"api",`import type {Arch} from "${target}";
${tags}
export const FnAttribute={
    Weak:{tag:"Weak"}, Inline:{tag:"Inline"}, AlwaysInline:{tag:"AlwaysInline"}, NoInline:{tag:"NoInline"},
    Cold:{tag:"Cold"}, Pure:{tag:"Pure"}, Const:{tag:"Const"},
    Target(value:string){return {tag:"Target",value} as const;},
    Visibility(value:Visibility){return {tag:"Visibility",value} as const;},
} as const;
export const VarAttribute={Section(value:string):VarAttribute{return {tag:"Section",value}}};
export type Option<T>=T|null;
// The lookup only passes the caller's opaque instance handle through.
export type Instance<tcx>=tcx;
export interface Symbol{as_str():string}
export interface Type<gcc>{make_pointer():Type<gcc>;eq(other:Type<gcc>):boolean}
export interface RValue<gcc>{get_type():Type<gcc>}
export interface LValue<gcc>{
    get_address(loc:null):RValue<gcc>;
    set_tls_model(model:TlsModel):void;
    add_attribute(attr:VarAttribute):void;
}
export interface Parameter<gcc>{to_rvalue():RValue<gcc>}
export interface Block<gcc>{
    add_eval(loc:null,v:RValue<gcc>):void;
    end_with_return(loc:null,v:RValue<gcc>):void;
    end_with_void_return(loc:null):void;
}
export interface Function<gcc>{
    add_attribute(attr:FnAttribute<gcc>):void;
    new_block(name:string):Block<gcc>;
    new_local(loc:null,t:Type<gcc>,name:string):LValue<gcc>;
    set_indirect_return():void;
    set_named_return_value(v:LValue<gcc>):void;
}
export interface Context<gcc>{
    new_type(t:"u8"):Type<gcc>;
    new_global(loc:null,k:GlobalKind,t:Type<gcc>,name:string):LValue<gcc>;
    new_parameter(loc:null,t:Type<gcc>,name:string):Parameter<gcc>;
    new_function(loc:null,k:FunctionType,t:Type<gcc>,params:Parameter<gcc>[],name:string,variadic:boolean):Function<gcc>;
    new_call(loc:null,fn:Function<gcc>,args:RValue<gcc>[]):RValue<gcc>;
}
export interface FnAbiGcc<gcc>{
    return_type:Type<gcc>;
    arguments_type:Type<gcc>[];
    is_c_variadic:boolean;
    on_stack_param_indices:ReadonlySet<number>;
    fn_attributes:FnAttribute<gcc>[];
    has_indirect_return:boolean;
}
export interface FnAbi<gcc,tcx>{
    gcc_type(cx:Inputs<gcc,tcx>):FnAbiGcc<gcc>;
    gcc_cconv(cx:Inputs<gcc,tcx>):Option<FnAttribute<gcc>>;
}
export interface RefCell<T>{borrow():T;borrow_mut():T}
export interface Table<K,V>{
    contains_key(key:K):boolean;
    index(key:K):V;
    get(key:K):V|undefined;
    insert(key:K,value:V):void;
    entry(key:K):{or_insert_with(create:()=>V):V};
}
export interface TyCtxt<tcx>{
    sess:{target:{is_like_darwin:boolean;is_like_windows:boolean;arch:Arch}};
    symbol_name(instance:Instance<tcx>):{name:string};
    dcx():{fatal(msg:string):never};
}
export abstract class Inputs<gcc,tcx>{
    abstract readonly tcx:TyCtxt<tcx>;
    abstract readonly context:Context<gcc>;
    abstract readonly linkage:{get():FunctionType;set(v:FunctionType):void};
    abstract readonly tls_model:TlsModel;
    abstract readonly functions:RefCell<Pick<Table<string,Function<gcc>>,"index"|"contains_key"|"insert">>;
    abstract readonly on_stack_function_params:RefCell<Pick<Table<Function<gcc>,ReadonlySet<number>>,"insert">>;
    abstract readonly functions_with_indirect_return:RefCell<Pick<Table<Function<gcc>,LValue<gcc>>,"entry">>;
    abstract generate_local_symbol_name(prefix:string):string;
    abstract type_void():Type<gcc>;
    abstract type_i32():Type<gcc>;
}
`);
  return {api,target};
}
