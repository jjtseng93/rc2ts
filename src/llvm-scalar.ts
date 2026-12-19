import type {Base,Cursor} from "./llvm";
import {scalarType,ScalarType,floatValue} from "./scalar";
export {scalarType,ScalarType};
export enum Signedness {Signed,Unsigned}
export enum OverflowOp {Add,Sub,Mul}
import {IntPredicate,RealPredicate} from "../output/rustc_codegen_ssa/src/common.partial";
export {IntPredicate,RealPredicate};
export const UNNAMED="";

export class Immediate{
  constructor(readonly ty:string,readonly text:string){}
  typed(){return this.ty+" "+this.text;}
}
export class MemoryInst extends Immediate{
  constructor(ty:string,text:string,private readonly lines:string[]){super(ty,text);}
  align(n:number){
    const line=this.lines.pop();
    if(typeof line!=="string")throw Error("missing memory instruction");
    this.lines.push(line+", align "+n);
  }
}

export class ScalarAbi{
  constructor(private readonly kind:ScalarType){}
  primitive(){return this.kind;}
  signedness(){return this.kind.signed()?Signedness.Signed:Signedness.Unsigned;}
}

export class Layout{
  readonly scalar:ScalarType;
  readonly immediate:string;
  readonly align:number;
  readonly memory:string;
  constructor(readonly ty:string){
    const scalar=this.scalar=scalarType(ty);
    this.immediate=scalar.floating()?(scalar.width===32?"float":"double"):
      scalar.width!==0?"i"+scalar.width:ty==="&str" || ty==="core::fmt::Arguments"?"%slice":"";
    this.align=scalar.width===0?8:Math.max(1,scalar.width/8);
    this.memory=ty==="bool"?"i8":this.immediate;
  }
  backend_repr(){return new ScalarAbi(this.scalar);}
  llvm_type(){return this.memory;}
  signedness(){return this.scalar.signed()?Signedness.Signed:Signedness.Unsigned;}
  is_floating_point(){return this.scalar.floating();}
  is_bool(){return this.scalar.tag==="Bool";}
}

// LLVM's hexadecimal spelling for a float is the exact double value of
// the rounded f32. Preserve the sign bit of negative zero as well.
export function llvmFloat(spelling:string,width:number){
  const negative=spelling.startsWith("-");
  const rounded=floatValue(negative?spelling.slice(1):spelling,width);
  const bits=new DataView(new ArrayBuffer(8));
  bits.setFloat64(0,negative?-rounded:rounded);
  return "0x"+bits.getBigUint64(0).toString(16).padStart(16,"0").toUpperCase();
}

export function emitValue(b:Cursor,ty:string,line:string){
  const name="%v"+b.module.next++;
  b.current().emit(name+" = "+line);
  return new Immediate(ty,name);
}

function binary(b:Cursor,opcode:string,a:Immediate,rhs:Immediate,result:string){
  if(a.ty!==rhs.ty)throw TypeError("LLVM operand types "+a.ty+" and "+rhs.ty);
  return emitValue(b,result,opcode+" "+a.typed()+", "+rhs.text);
}

// Bind the names selected by rustc_codegen_llvm's math_builder_methods!.
// LLVM neg/not are convenience builders for sub/xor.
export function math(name:string){
  const opcode=name.slice("LLVMBuild".length).toLowerCase();
  return function(this:Base,a:Immediate,b?:Immediate){
    const cursor=this.llbuilder_raw;
    if(opcode==="neg")return binary(cursor,"sub",new Immediate(a.ty,"0"),a,a.ty);
    if(opcode==="not")return binary(cursor,"xor",a,new Immediate(a.ty,"-1"),a.ty);
    if(opcode==="fneg")return emitValue(cursor,a.ty,"fneg "+a.typed());
    if(!b)throw TypeError("missing binary operand");
    return binary(cursor,opcode,a,b,a.ty);
  };
}

export function overflow(b:Cursor,name:string,width:number,lhs:Immediate,rhs:Immediate){
  const ty="i"+width,ret="{ "+ty+", i1 }",fn="@"+name+"."+ty;
  if(lhs.ty!==ty || rhs.ty!==ty)throw Error("overflow intrinsic layout");
  // At -O0 LLVM can lower smul.with.overflow.i128 to __muloti4, which
  // libgcc lacks. Form the exact signed product and test whether the low
  // half sign-extends back to it. Keep the intrinsic's {result, flag} ABI.
  if(width===128 && name==="llvm.smul.with.overflow"){
    const wideLhs=emitValue(b,"i256","sext "+lhs.typed()+" to i256");
    const wideRhs=emitValue(b,"i256","sext "+rhs.typed()+" to i256");
    const product=emitValue(b,"i256","mul nsw "+wideLhs.typed()+", "+wideRhs.text);
    const low=emitValue(b,ty,"trunc "+product.typed()+" to "+ty);
    const extended=emitValue(b,"i256","sext "+low.typed()+" to i256");
    const flag=emitValue(b,"i1","icmp ne "+product.typed()+", "+extended.text);
    const pair=emitValue(b,ret,"insertvalue "+ret+" poison, "+low.typed()+", 0");
    return emitValue(b,ret,"insertvalue "+pair.typed()+", "+flag.typed()+", 1");
  }
  b.module.declarations.add("declare "+ret+" "+fn+"("+ty+", "+ty+")");
  return emitValue(b,ret,"call "+ret+" "+fn+"("+lhs.typed()+", "+rhs.typed()+")");
}
const integers=Object.values(IntPredicate);
const reals=Object.values(RealPredicate);
export const scalarLLVM={
  LLVMBuildICmp(b:Cursor,op:IntPredicate,lhs:Immediate,rhs:Immediate,name:string){
    return binary(b,"icmp "+String(integers.at(op)).slice(3).toLowerCase(),lhs,rhs,"i1");
  },
  LLVMBuildFCmp(b:Cursor,op:RealPredicate,lhs:Immediate,rhs:Immediate,name:string){
    return binary(b,"fcmp "+String(reals.at(op)).replace("Predicate","").slice(4).toLowerCase(),lhs,rhs,"i1");
  },
  LLVMBuildTrunc(b:Cursor,val:Immediate,ty:string,name:string){
    return emitValue(b,ty,"trunc "+val.typed()+" to "+ty);
  },
  LLVMBuildZExt(b:Cursor,val:Immediate,ty:string,name:string){
    return emitValue(b,ty,"zext "+val.typed()+" to "+ty);
  },
  LLVMBuildExtractValue(b:Cursor,val:Immediate,idx:number,name:string){
    const ty=idx===0?val.ty.slice(2,val.ty.indexOf(",")):"i1";
    return emitValue(b,ty,"extractvalue "+val.typed()+", "+idx);
  },
  LLVMBuildAlloca(b:Cursor,ty:string,name:string){
    const ptr="%local"+b.module.allocations.length;
    b.module.allocations.push("  "+ptr+" = alloca "+ty);
    return new MemoryInst("ptr",ptr,b.module.allocations);
  },
  LLVMSetAlignment(val:MemoryInst,align:number){val.align(align);},
  LLVMBuildLoad2(b:Cursor,ty:string,ptr:Immediate,name:string){
    const val=emitValue(b,ty,"load "+ty+", "+ptr.typed());
    return new MemoryInst(ty,val.text,b.current().body);
  },
  LLVMBuildStore(b:Cursor,val:Immediate,ptr:Immediate){
    b.current().emit("store "+val.typed()+", "+ptr.typed());
    return new MemoryInst("void","",b.current().body);
  }
};
