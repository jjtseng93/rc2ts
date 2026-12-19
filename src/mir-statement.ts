export type {SourceInfo} from "../output/rustc_middle/src/mir/mod.partial";
export {BinOp} from "../output/rustc_middle/src/mir/syntax.partial";
export {StmtDebugInfos,type StatementKind} from "./mir";
export {arms,type Option} from "./compat";
export * as hir from "../output/rustc_ast/src/ast.partial";

export function match<T extends number>(key:T,table:readonly T[]){
  for(let i=0;i<table.length;i+=2)if(key===table[i])return table[i+1];
  return null;
}
import {scalarType} from "./scalar";
export function assert_eq(lhs_ty:string,rhs_ty:string){
  if(lhs_ty!==rhs_ty)throw TypeError("incompatible MIR operands");
}
export type Ty<tcx>=string;
export type TyCtxt<tcx>={types:{bool:string}};
export const Ty={
  new_tup(ty:string,flag="bool"){return "("+ty+", "+flag+")";},
  new_uint(ty:string){
    if(!scalarType(ty).signed())throw Error("expected signed integer");
    return "u"+ty.slice(1);
  }
};
