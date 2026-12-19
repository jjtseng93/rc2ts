import type {AssertKind,BinOp} from "../output/rustc_middle/src/mir/syntax.partial";
export {BinOp} from "../output/rustc_middle/src/mir/syntax.partial";

// The other fields in AssertKind are runtime operands. Pattern selection
// only needs the discriminant and, for Overflow, the MIR binary operator.
export const OverflowNeg=-1,DivisionByZero=-2,RemainderByZero=-3;
export function Overflow(op:BinOp){return op;}
export function match<T>(pairs:readonly [number,T][]){
  const table=new Map<number,T>(pairs);
  return <O>(msg:AssertKind<O>):T=>{
    let key:number;
    switch(msg.tag){
      case "Overflow": key=msg.op;break;
      case "OverflowNeg": key=OverflowNeg;break;
      case "DivisionByZero": key=DivisionByZero;break;
      case "RemainderByZero": key=RemainderByZero;break;
    }
    const item=table.get(key);
    if(item===undefined)throw Error("unknown panic function");
    return item;
  };
}

// The minimal sysroot passes the static core panic message as a slice.
export enum LangItem{
  PanicAddOverflow="attempt to add with overflow",
  PanicSubOverflow="attempt to subtract with overflow",
  PanicMulOverflow="attempt to multiply with overflow",
  PanicDivOverflow="attempt to divide with overflow",
  PanicRemOverflow="attempt to calculate the remainder with overflow",
  PanicShlOverflow="attempt to shift left with overflow",
  PanicShrOverflow="attempt to shift right with overflow",
  PanicNegOverflow="attempt to negate with overflow",
  PanicDivZero="attempt to divide by zero",
  PanicRemZero="attempt to calculate the remainder with a divisor of zero"
}
export {SwitchTargets,ThinVec,type BasicBlock,TerminatorKind} from "./mir";
export type {Operand} from "../output/rustc_middle/src/mir/syntax.partial";
