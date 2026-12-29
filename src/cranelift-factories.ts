// These are external package inputs, never an alternate implementation of
// rustc's wrapper logic. Consumers pass their own linked constructors.
import {clifInstructions} from "./clif-inputs";
import type {RecordIndex,RecordScope} from "./record-index";
import {source,requireCode} from "./jit-lanes";
import {groupEnd,identifierToken} from "./rust";
import {sameBinding} from "./input-shapes";
import {unitEnum} from "./unit-enum";
import {need} from "./traversal-model";
import {checkSimilarity} from "./similarity";

export function tags(owner:RecordScope,id:string,required:string[]){
  const tokens=source(owner);
  const from=requireCode(tokens,"pub enum "+id+" {");
  const to=groupEnd(tokens,from-1);
  const body=tokens.slice(from,to-1);
  need(body.length%2===0&&body.every((k,i)=>i%2?k===",":identifierToken(k)),"unit enum "+id);
  const names=body.filter((k,i)=>i%2===0);
  need(names.length===new Set(names).size&&required.every(n=>names.includes(n)),"enum members "+id);
  const ts=unitEnum(id,names.map(name=>({name,docs:[]})));
  checkSimilarity(owner.id,tokens.slice(from-4,to).join(" "),ts);
  return ts;
}

export function clifFactories(ctx:RecordIndex,other:RecordScope){
  const s=ctx.scope;
  function dependency(name:string,kind:string,crate="cranelift-codegen"){
    const path=name.split("::"),b=s.find(path);
    need(b&&b.name===path.at(-1)&&b.kind===kind&&b.owner.registry===crate+"-0.138.0","unlinked "+name);
    return b.owner;
  }
  for(const key of ["Module","Signature","Linkage","FunctionBuilder","FunctionBuilderContext","Value","InstBuilder","Context"]){
    const dep=other.find([key]);
    need(dep&&sameBinding(s.find([key]),dep),"wrapper dependency "+key);
  }
  const frontend=dependency("FunctionBuilder","struct","cranelift-frontend");
  const mod=dependency("Module","trait","cranelift-module");
  const abi=dependency("Signature","struct");
  need(frontend===dependency("FunctionBuilderContext","struct","cranelift-frontend")&&
      mod===dependency("Linkage","enum","cranelift-module")&&abi===dependency("AbiParam","struct"),"inconsistent factories");
  const f=source(frontend),m=source(mod),sig=source(abi);
  requireCode(f,"impl FunctionBuilderContext{pub fn new()->Self");
  requireCode(f,"pub fn new(func:&'a mut Function,func_ctx:&'a mut FunctionBuilderContext)->Self");
  requireCode(f,"pub func:&'a mut Function,");
  requireCode(f,"pub fn create_block(&mut self)->Block");
  requireCode(f,"pub fn switch_to_block(&mut self,block:Block)");
  requireCode(f,"pub fn ins<'short>(&'short mut self)->FuncInstBuilder<'short,'a>");
  requireCode(f,"pub fn inst_results(&self,inst:Inst)->&[Value]");
  requireCode(f,"pub fn seal_all_blocks(&mut self)");
  requireCode(f,"pub fn finalize(mut self,frontend_config:TargetFrontendConfig)");
  requireCode(m,"pub type ModuleResult<T> = Result<T,ModuleError>;");
  requireCode(m,"pub struct FuncId(u32);");
  requireCode(m,"fn target_config(&self)->isa::TargetFrontendConfig");
  requireCode(m,"fn declare_function(&mut self,name:&str,linkage:Linkage,signature:&ir::Signature,)->ModuleResult<FuncId>;");
  requireCode(m,"fn declare_func_in_func(&mut self,func_id:FuncId,func:&mut ir::Function)->ir::FuncRef");
  requireCode(m,"fn define_function(&mut self,func:FuncId,ctx:&mut Context)->ModuleResult<()>");
  requireCode(sig,"pub struct Signature{pub params:Vec<AbiParam>,pub returns:Vec<AbiParam>,pub call_conv:CallConv,}");
  requireCode(sig,"pub struct AbiParam{pub value_type:Type,pub purpose:ArgumentPurpose,pub extension:ArgumentExtension,}");
  requireCode(sig,"pub fn new(vt:Type)->Self{Self{value_type:vt,extension:ArgumentExtension::None,purpose:ArgumentPurpose::Normal,}");
  const context=source(dependency("Context","struct"));
  requireCode(context,"pub func:Function,");
  requireCode(context,"pub fn new()->Self");
  const isa=source(dependency("cranelift_codegen::isa::TargetFrontendConfig","struct"));
  requireCode(isa,"pub default_call_conv:CallConv,");
  requireCode(isa,"pub fn pointer_type(self)->ir::Type");
  requireCode(source(dependency("Type","struct")),"pub struct Type(u16);");
  const func=source(dependency("Function","struct"));
  requireCode(func,"pub stencil:FunctionStencil,");
  requireCode(func,"impl core::ops::Deref for Function {type Target=FunctionStencil;fn deref(&self)->&Self::Target{&self.stencil}}");
  requireCode(func,"pub signature:Signature,");
  requireCode(func,"pub dfg:DataFlowGraph,");
  const graph=source(dependency("cranelift_codegen::ir::dfg::DataFlowGraph","struct"));
  requireCode(graph,"pub fn append_block_param(&mut self,block:Block,ty:Type)->Value");
  for(const name of ["Block","Value","FuncRef","Inst"])
    requireCode(source(dependency(name,"struct")),"pub struct "+name+"(u32);");
  const b=dependency("InstBuilder","trait");
  requireCode(source(b),'include!(concat!(env!("OUT_DIR"),"/inst_builder.rs"));');
  const {provider,gen,formats,instructions}=clifInstructions(b);
  need(provider.registry==="cranelift-codegen-meta-0.138.0","Cranelift instruction generator");
  requireCode(gen,'fmt.add_block("pub trait InstBuilder<\'f>: InstBuilderBase<\'f>",');
  requireCode(gen,"gen_inst_builder(inst,&inst.format,fmt);");
  requireCode(source(provider.child("cdsl")?.child("instructions")),'if &self.name=="return"{"return_"}else{&self.name}');
  requireCode(formats,'multiary:Builder::new("MultiAry").varargs().build(),');
  requireCode(formats,'call:Builder::new("Call").imm(&entities.func_ref).varargs().build(),');
  for(const [op,fmt] of [["return","multiary"],["call","call"]]){
    const at=requireCode(instructions,'Inst::new("'+op+'",');
    const window=instructions.slice(at+1,at+140);
    requireCode(window.slice(0,7),',&formats.'+fmt+',)');
    requireCode(window,'Operand::new("rvals",&entities.varargs)');
    if(op==="call"){
      requireCode(window,'Operand::new("FN",&entities.func_ref)');
      requireCode(window,'Operand::new("args",&entities.varargs)');
    }
  }
  const linkage=tags(mod,"Linkage",["Import","Export"]);
  const cc=tags(dependency("cranelift_codegen::isa::CallConv","enum"),"CallConv",[]);
  return ctx.provide(s,"api",`export type {TyCtxt} from "rustc_symbol_mangling/v0/@api";
export {type str, type Option, Some, None, panic} from "@rc2ts/compat";
${linkage}
${cc}
export type Type=number;
export type Value=number;
export type FuncId=number;
export type Block=number;
export type Inst=number;
export type FuncRef=number;
export interface AbiParam{readonly value_type:Type}
export interface Signature{call_conv:CallConv;params:AbiParam[];returns:AbiParam[]}
export interface TargetFrontendConfig{readonly default_call_conv:CallConv;pointer_type():Type}
export interface FunctionStencil{
    signature:Signature;
    dfg:{append_block_param(block:Block,ty:Type):Value};
}
export interface Function{stencil:FunctionStencil}
export interface Context{func:Function}
export interface ModuleResult<T>{unwrap():T}
export interface Module{
    target_config():TargetFrontendConfig;
    declare_function(name:string,linkage:Linkage,sig:Signature):ModuleResult<FuncId>;
    declare_func_in_func(id:FuncId,func:Function):FuncRef;
    define_function(id:FuncId,ctx:Context):ModuleResult<void>;
}
export interface InstBuilder{
    call(callee:FuncRef,args:readonly Value[]):Inst;
    return_(results:readonly Value[]):Inst;
}
export interface FunctionBuilder{
    readonly func:Function;
    create_block():Block;
    switch_to_block(block:Block):void;
    ins():InstBuilder;
    inst_results(inst:Inst):readonly Value[];
    seal_all_blocks():void;
    finalize(config:TargetFrontendConfig):void;
}
export interface Factories<B extends object>{
    readonly Context:{new:()=>Context};
    readonly AbiParam:{new:(ty:Type)=>AbiParam};
    readonly FunctionBuilderContext:{new:()=>B};
    readonly FunctionBuilder:{new:(func:Function,state:B)=>FunctionBuilder};
}
`);
}
