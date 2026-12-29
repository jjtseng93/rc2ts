import type {RecordIndex,RecordScope} from "./record-index";
import type {Directives} from "./use";
import {find,same,entries} from "./query-contract";
import {signature,variantTags} from "./lint-handler";
import {need} from "./traversal-model";
import {source,requireCode} from "./jit-lanes";
import {unitEnum} from "./unit-enum";
import {groupEnd} from "./rust";
import {parts} from "./item-syntax";
import {recordFamily} from "./record-modules";
import {internProjection} from "./intern-projection";

// Only describe the compiler and gccjit handles passed to the builder.
// Calls target those handles. No compiler or native operation is simulated.
function context(s:RecordScope){
  const b=find(s,"Builder").owner,src=b.parent?.(),cx=find(b,"CodegenCx").owner;
  signature(b,"pub cx:&'a CodegenCx<'gcc,'tcx>, pub block:Block<'gcc>,pub location:Option<Location<'gcc>>,");
  signature(b,"impl<'a,'gcc,'tcx> Deref for Builder<'a,'gcc,'tcx>{type Target=CodegenCx<'gcc,'tcx>;fn deref<'b>(&'b self)->&'a Self::Target{self.cx}}");
  const tcx=find(b,"TyCtxt").owner,session=find(tcx,"Session").owner;
  signature(tcx,"pub sess:&'tcx Session,");
  signature(session,"pub target:Target,");
  signature(session,"pub rust_target_features:FxIndexSet<Symbol>,");
  same(session,"Symbol",find(s,"Symbol"));
  same(session,"Target",find(find(s,"Arch").owner,"Target"));
  signature(b,"fn tcx(&self)->TyCtxt<'tcx>");
  signature(b,"pub fn current_func(&self)->Function<'gcc>");
  signature(b,"fn switch_to_block(&mut self,block:Self::BasicBlock)");
  signature(b,"fn llbb(&self)->Block<'gcc>");
  signature(b,"pub fn new_temp(&self,function:Function<'gcc>,location:Option<Location<'gcc>>,typ:Type<'gcc>,)->LValue<'gcc>");
  signature(b,"fn select(&mut self,cond:RValue<'gcc>,then_val:RValue<'gcc>,mut else_val:RValue<'gcc>,)->RValue<'gcc>");
  signature(cx,"pub context:&'gcc Context<'gcc>,");
  signature(cx,"pub bool_type:Type<'gcc>,");
  signature(cx,"pub supports_128bit_integers:bool,");
  signature(src?.child("type_"),"pub fn type_ix(&self,num_bits:u64)->Type<'gcc>");
  for(const op of ["to_signed","to_unsigned"])signature(find(s,"SignType").owner,"fn "+op+"(&self,cx:&CodegenCx<'gcc,'tcx>)->Type<'gcc>;");
  for(const method of ["bits","bytes"])signature(find(s,"Size").owner,"pub const fn "+method+"(self)->u64");
}

function gccjit(s:RecordScope){
  const r=s.find(["RValue"])?.owner,lib=r?.parent?.(),block=lib?.child("block"),c=lib?.child("context"),fn=lib?.child("function");
  need(r&&block&&lib&&lib.registry==="gccjit-8.0.0","missing gccjit input");
  requireCode(source(r),"pub fn get_type(&self)->Type<'ctx>");
  requireCode(source(r),"fn to_rvalue(&self)->RValue<'ctx>");
  requireCode(source(fn),"pub fn get_param(&self,idx:i32)->Parameter<'ctx>");
  requireCode(source(fn),"pub fn new_block<S:AsRef<str>>(&self,name:S)->Block<'ctx>");
  requireCode(source(block),"pub fn add_assignment<L:ToLValue<'ctx>,R:ToRValue<'ctx>>(&self,loc:Option<Location<'ctx>>,assign_target:L,value:R,)");
  requireCode(source(block),"pub fn end_with_jump(&self,loc:Option<Location<'ctx>>,target:Block<'ctx>)");
  requireCode(source(block),"pub fn end_with_conditional<T:ToRValue<'ctx>>(&self,loc:Option<Location<'ctx>>,cond:T,on_true:Block<'ctx>,on_false:Block<'ctx>,)");
  requireCode(source(c),"pub fn get_builtin_function<'a,S:AsRef<str>>(&'a self,name:S)->Function<'a>");
  requireCode(source(c),"pub fn new_rvalue_zero<'a>(&'a self,ty:types::Type<'a>)->RValue<'a>");
  requireCode(source(c),"pub fn new_cast<'a,T:ToRValue<'a>>(&'a self,loc:Option<Location<'a>>,value:T,dest_type:types::Type<'a>,)->RValue<'a>");
  requireCode(source(c),"pub fn new_binary_op<'a,L:ToRValue<'a>,R:ToRValue<'a>>(&'a self,loc:Option<Location<'a>>,op:BinaryOp,ty:types::Type<'a>,left:L,right:R,)->RValue<'a>");
  requireCode(source(c),"pub fn new_unary_op<'a,T:ToRValue<'a>>(&'a self,loc:Option<Location<'a>>,op:UnaryOp,ty:types::Type<'a>,target:T,)->RValue<'a>");
  requireCode(source(c),"pub fn new_comparison<'a,L:ToRValue<'a>,R:ToRValue<'a>>(&'a self,loc:Option<Location<'a>>,op:ComparisonOp,left:L,right:R,)->RValue<'a>");
  requireCode(source(c),"pub fn new_call<'a>(&'a self,loc:Option<Location<'a>>,func:Function<'a>,args:&[RValue<'a>],)->RValue<'a>");
  const row=source(block);
  return ["BinaryOp","ComparisonOp","UnaryOp"].map(name=>{
    const start=requireCode(row,"pub enum "+name+" {");
    return unitEnum(name,parts(row.slice(start,groupEnd(row,start-1)-1)).map(v=>{
      need(v.length===1,"unit operation");
      return {name:v[0],docs:[]};
    }));
  }).join("\n");
}
export function builtinInputs(ctx:RecordIndex,d:Directives,compat:string,debug:boolean){
  const s=ctx.scope,imports=["gccjit::{BinaryOp,ComparisonOp,RValue,ToRValue,Type,UnaryOp}","rustc_abi::Size",
    "rustc_codegen_ssa::common::AtomicRmwBinOp","rustc_codegen_ssa::traits::BuilderMethods","rustc_middle::ty::layout::HasTyCtxt",
    "rustc_span::Symbol","rustc_target::spec::Arch","crate::builder::Builder","crate::common::SignType"];
  const paths=imports.flatMap(t=>t.includes("{")?t.slice(t.indexOf("{")+1,-1).split(",").map(n=>t.split("{")[0]+n):[t]);
  need(d.uses.length===paths.length,"builder imports");
  for(const path of paths){
    const name=path.split("::").at(-1)!,b=s.find(path.split("::"));
    need(d.uses.some(u=>u.local===name&&u.path.join("::")===path&&!u.glob&&!u.vis)&&b&&b.name===name,"builder input "+name);
    same(s,name,b);
  }
  context(s);
  const tags=gccjit(s),op=find(s,"AtomicRmwBinOp"),arch=find(s,"Arch"),symbol=find(s,"Symbol");
  const ops=variantTags(op.owner,op.name),cases=new Set(entries(op).keys());
  // Publish the same interner used by the symbol tests so external
  // sessions can share its storage, including the existing Break keyword.
  const symbols=internProjection(ctx,symbol.owner,compat,debug,new Set(["Break"]));
  const family=recordFamily(ctx,find(arch.owner,"Target")),group=family.groups.get(arch.owner);
  need(group&&group.ts.includes("export const Arch = {"),"target architecture input");
  for(const dep of family.full.keys())ctx.link(dep);
  for(const g of family.groups.values())ctx.provide(g.scope,g.key,g.ts,undefined,!!g.directory);
  const target=group.spec;
  const api=ctx.provide(s,"api",`import type {Symbol} from "${symbols}";
import type {Arch} from "${target}";
${tags}
${ops}
export interface Type<gcc>{
    to_signed(cx:CodegenCx<gcc>):Type<gcc>;
    to_unsigned(cx:CodegenCx<gcc>):Type<gcc>;
}
export interface Size{bits():bigint;bytes():bigint}
export interface RValue<gcc>{get_type():Type<gcc>}
export interface ToRValue<gcc>{to_rvalue():RValue<gcc>}
export interface Function<gcc>{
    get_param(index:number):ToRValue<gcc>;
    new_block(name:string):Block<gcc>;
}
export interface Block<gcc>{
    add_assignment(loc:gcc,target:ToRValue<gcc>,value:RValue<gcc>):void;
    end_with_jump(loc:gcc,target:Block<gcc>):void;
    end_with_conditional(loc:gcc,cond:RValue<gcc>,yes:Block<gcc>,no:Block<gcc>):void;
}
export interface Context<gcc>{
    get_builtin_function(name:string):Function<gcc>;
    new_rvalue_zero(ty:Type<gcc>):RValue<gcc>;
    new_cast(loc:gcc,value:RValue<gcc>,ty:Type<gcc>):RValue<gcc>;
    new_call(loc:gcc,func:Function<gcc>,args:RValue<gcc>[]):RValue<gcc>;
    new_comparison(loc:gcc,op:ComparisonOp,left:RValue<gcc>,right:RValue<gcc>):RValue<gcc>;
    new_binary_op(loc:gcc,op:BinaryOp,ty:Type<gcc>,left:RValue<gcc>,right:RValue<gcc>):RValue<gcc>;
    new_unary_op(loc:gcc,op:UnaryOp,ty:Type<gcc>,value:RValue<gcc>):RValue<gcc>;
}
export interface CodegenCx<gcc>{
    readonly supports_128bit_integers:boolean;
    readonly context:Context<gcc>;
    readonly bool_type:Type<gcc>;
    type_ix(bits:bigint):Type<gcc>;
}
export abstract class BuilderInputs<a,gcc,tcx> implements CodegenCx<gcc>{
    abstract readonly supports_128bit_integers:boolean;
    abstract readonly context:Context<gcc>;
    abstract readonly location:gcc;
    abstract readonly bool_type:Type<gcc>;
    abstract type_ix(bits:bigint):Type<gcc>;
    abstract tcx():{sess:{target:{arch:Arch};rust_target_features:{contains(sym:Symbol):boolean}}};
    abstract llbb():Block<gcc>;
    abstract switch_to_block(block:Block<gcc>):void;
    abstract current_func():Function<gcc>;
    abstract new_temp(func:Function<gcc>,loc:gcc,ty:Type<gcc>):ToRValue<gcc>;
    abstract select(cond:RValue<gcc>,yes:RValue<gcc>,no:RValue<gcc>):RValue<gcc>;
}
`);
  const architectures=new Set(group.ts.split("export const Arch = {")[1].split("}")[0].split(",").map(entry=>entry.split(":")[0].trim()));
  return {api,symbols,target,cases,architectures};
}
