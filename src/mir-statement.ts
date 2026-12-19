export type {SourceInfo} from "../output/rustc_middle/src/mir/mod.partial";
export {BinOp} from "../output/rustc_middle/src/mir/syntax.partial";
export {StmtDebugInfos,type StatementKind} from "./mir";
export {arms,type Option} from "./compat";
export * as hir from "../output/rustc_ast/src/ast.partial";

export function match<T extends number>(key:T,table:readonly T[]){
  for(let i=0;i<table.length;i+=2)if(key===table[i])return table[i+1];
  return null;
}
