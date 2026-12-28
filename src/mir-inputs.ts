// The isolated tree contains complete translations only. Reach the
// separately generated MIR projections through the compiler's API.
export type {SourceInfo} from "../output/rustc_middle/src/mir/mod.partial";
export type {Place,Operand,TerminatorKind,ConstOperand} from "../output/rustc_middle/src/mir/syntax.partial";
export {if_} from "../output/rustc_middle/src/mir/terminator.partial";
export {BlockAnd,LocalPlace,FnOnce,ScopeOnce} from "./host-block";
export {BlockVec,FinalVec,Either,ThinVec,Constant,Rvalue,WithRetag} from "./mir-cfg";
export {from_assign_op,BinOp} from "../output/rustc_middle/src/mir/syntax.partial";
