// The isolated tree contains complete translations only. Reach the
// separately generated MIR projections through the compiler's API.
export {SourceInfo} from "../output/rustc_middle/src/mir/mod.partial";
export type {Place,Operand,TerminatorKind,ConstOperand} from "../output/rustc_middle/src/mir/syntax.partial";
export {if_} from "../output/rustc_middle/src/mir/terminator.partial";
export {BlockAnd,LocalPlace,FnOnce,ScopeOnce} from "./host-block";
export {BlockVec,FinalVec,Either,ThinVec,Constant,Rvalue,WithRetag} from "./mir-cfg";
export {from_assign_op,BinOp} from "../output/rustc_middle/src/mir/syntax.partial";
export {type usize,assert} from "./compat";
export class Range<T>{constructor(public start:T,public end:T){}}
export const iter={repeat(value:bigint){return {take:(count:number)=>({value,count})}}};
// Vec<u64> for word-indexed memory. Store to a native unsigned lane
// after the full bigint operation so shifts discard exactly the high bits.
export class Vec{
 private data=new BigUint64Array(0)
 get length(){return this.data.length}
 extend({value,count}:{value:bigint,count:number}){
  const n=Number(this.data.length);
  if(!Number.isSafeInteger(count)||count<0||count>0xffff_ffff-n)throw RangeError("Vec capacity");
  const out=new BigUint64Array(n+Number(count));out.set(this.data);out.fill(value,n);this.data=out;
 }
 get(index:number){return BigInt(this.data[index])}
 set(index:number,value:bigint){if(!Number.isInteger(index)||index<0||index>=this.length)throw RangeError("block index");this.data[index]=value}
 or(index:number,value:bigint){this.set(index,BigInt(this.get(index))|BigInt(value))}
 and(index:number,value:bigint){this.set(index,BigInt(this.get(index))&BigInt(value))}
}
export {Operand as TempOperand,IndexVec as TempLocals} from "./mir-values";
export {Pu128,SmallVec,type Slice as SwitchSlice,Iterator as SwitchIterator,iter as switchIter,smallvec,bug as switchBug} from "./switch-store";
