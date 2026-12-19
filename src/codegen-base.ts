export * as common from "../output/rustc_codegen_ssa/src/common.partial";
export {IntPredicate,RealPredicate} from "../output/rustc_codegen_ssa/src/common.partial";
export {BinOp} from "../output/rustc_middle/src/mir/syntax.partial";
export {Signedness,type Immediate as Value} from "./llvm-scalar";
export type {SBuilder as Bx} from "../output/rustc_codegen_llvm/src/builder.partial";
export {arms,type bool} from "./compat";
import type {BinOp} from "../output/rustc_middle/src/mir/syntax.partial";
import {Signedness} from "./llvm-scalar";

export function match<T>(patterns:readonly [BinOp,Signedness|null,T][]){
  const signed=new Map<BinOp,T>(),unsigned=new Map<BinOp,T>();
  for(const [op,sign,v] of patterns){
    if(sign!==Signedness.Unsigned)signed.set(op,v);
    if(sign!==Signedness.Signed)unsigned.set(op,v);
  }
  return (op:BinOp,signedness:Signedness)=>{
    const p=(signedness===Signedness.Signed?signed:unsigned).get(op);
    if(p===undefined)throw RangeError("expected comparison");
    return p;
  };
}
