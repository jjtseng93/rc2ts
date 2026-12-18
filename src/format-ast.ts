export type {Ident,Span} from "./parse-compat";
export type {Expr} from "../output/rustc_ast/src/ast.partial";
export type {LitKindValue as LitKind} from "../output/rustc_ast/src/token.partial";
export type {Symbol,Option,Result,Box,usize,u16,char,bool,Variant} from "./compat";
export {variant} from "./ast";
export type FxHashMap<K,V>=Map<K,V>;
export {Vec} from "./compat";
export const FxHashMap={default<K,V>():FxHashMap<K,V>{return new Map<K,V>();}};
// Keep string payloads separate from the object payload of StmtKind.
export function literal<T>(){
  return (text:T)=>({tag:"Literal" as const,text});
}
