import {IntTy,UintTy,FloatTy,Mutability,Pinnedness,Movability,
  IntTyImpl,UintTyImpl,FloatTyImpl,MutabilityImpl,PinnednessImpl,
  DebugForIntTy,DebugForUintTy,DebugForFloatTy,visit} from "../output/rustc_ast_ir/src/lib";
import {Ok,Err,type fmt} from "../src/compat";

class Sink{
  text="";
  constructor(private fail:boolean){}
  write_str(s:string):fmt.Result{
    this.text+=s;
    return this.fail?Err(Error("拒絕")):Ok(undefined);
  }
}
export function verify(){
  const dst=new Sink(false),bad=new Sink(true);
  for(let i=IntTy.Isize;i<=IntTy.I128;i++){
    const u=IntTyImpl.to_unsigned(i);
    if(UintTyImpl.to_signed(u)!==i||IntTyImpl.name(i)!==IntTyImpl.name_str(i)||
      UintTyImpl.name(u)!==UintTyImpl.name_str(u))throw Error("signedness");
    if(IntTyImpl.bit_width(IntTyImpl.normalize(i,64))!==UintTyImpl.bit_width(UintTyImpl.normalize(u,64)))throw Error("width");
  }
  if(!DebugForIntTy.fmt(IntTy.I8,dst).ok||!DebugForUintTy.fmt(UintTy.Usize,dst).ok||
    !DebugForFloatTy.fmt(FloatTy.F128,dst).ok||dst.text!=="i8usizef128"||
    DebugForIntTy.fmt(IntTy.I32,bad).ok||bad.text!=="i32")throw Error("fmt");
  if(FloatTyImpl.name(FloatTy.F32)!=="f32"||FloatTyImpl.bit_width(FloatTy.F64)!==64||
    !MutabilityImpl.is_mut(Mutability.Mut)||!MutabilityImpl.is_not(Mutability.Not)||
    PinnednessImpl.prefix_str(Pinnedness.Pinned,Mutability.Not)!=="pin const "||
    PinnednessImpl.prefix_str(Pinnedness.Not,Mutability.Mut)!=="mut "||
    !PinnednessImpl.is_pinned(Pinnedness.Pinned)||Number(Movability.Static)!==0)throw Error("classification");
  if(visit.Unit.branch(visit.Unit.output())!==undefined)throw Error("module");
}
if(import.meta.main)verify();
