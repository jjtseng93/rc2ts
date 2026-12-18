export {type Parser,token,type Span} from "./quoted";
export {ForceCollect,AllowConstBlockItems} from "../output/rustc_parse/src/parser/mod.partial";
export {AttemptLocalParseRecovery} from "../output/rustc_parse/src/parser/diagnostics.partial";
export * as ast from "../output/rustc_ast/src/ast.partial";
export {type PResult,type Box,type Option,type Variant} from "./ast";
export {Some,None} from "./compat";
export type SmallVec<T>=T[];
export function frag<T>(){
  return <K extends string>(tag:K)=>(value:T)=>({tag,ast:value,stmts:null});
}
export function list<T>(){
  return <K extends string>(tag:K)=>(stmts:T)=>({tag,ast:null,stmts});
}
