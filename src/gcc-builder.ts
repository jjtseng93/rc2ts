// The Rust builder is borrowed from the caller. Verify its deref target
// before making CodegenCx fields accessible through the same receiver.
import type {RecordScope} from "./record-index";
import {find} from "./query-contract";
import {signature} from "./lint-handler";
import {need} from "./traversal-model";
import {source,requireCode} from "./jit-lanes";

export function gccBuilder(s:RecordScope){
  const b=find(s,"Builder").owner,src=b.parent?.(),cx=find(b,"CodegenCx").owner;
  need(b.id==="rustc_codegen_gcc::builder"&&src&&cx.id===src.id+"::context","GCC context");
  signature(b,"pub cx:&'a CodegenCx<'gcc,'tcx>, pub block:Block<'gcc>,pub location:Option<Location<'gcc>>,");
  signature(b,"impl<'a,'gcc,'tcx> Deref for Builder<'a,'gcc,'tcx>{type Target=CodegenCx<'gcc,'tcx>;fn deref<'b>(&'b self)->&'a Self::Target{self.cx}}");
  signature(b,"pub fn current_func(&self)->Function<'gcc>");
  signature(b,"fn llbb(&self)->Block<'gcc>");
  signature(b,"pub fn new_temp(&self,function:Function<'gcc>,location:Option<Location<'gcc>>,typ:Type<'gcc>,)->LValue<'gcc>");
  signature(cx,"pub context:&'gcc Context<'gcc>,");
  return {b,src,cx};
}

export function gccHandles(s:RecordScope){
  const r=s.find(["RValue"])?.owner,lib=r?.parent?.(),block=lib?.child("block"),c=lib?.child("context"),fn=lib?.child("function");
  need(r&&block&&lib&&c&&fn&&lib.registry==="gccjit-8.0.0","missing gccjit input");
  requireCode(source(r),"pub fn get_type(&self)->Type<'ctx>");
  requireCode(source(r),"fn to_rvalue(&self)->RValue<'ctx>");
  requireCode(source(c),"pub fn new_rvalue_zero<'a>(&'a self,ty:types::Type<'a>)->RValue<'a>");
  requireCode(source(c),"pub fn new_cast<'a,T:ToRValue<'a>>(&'a self,loc:Option<Location<'a>>,value:T,dest_type:types::Type<'a>,)->RValue<'a>");
  return {r,lib,block,c,fn};
}
