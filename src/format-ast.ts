export {assert_eq} from "./std-checked";
export type {Ident,Span} from "./parse-compat";
export type {Expr} from "../output/rustc_ast/src/ast.partial";
export type {LitKindValue as LitKind} from "../output/rustc_ast/src/token.partial";
export type {Symbol,Option,Result,Box,usize,u16,char,bool,Variant} from "./compat";
export {variant} from "./ast";
export type FxHashMap<K,V>=Map<K,V>;
// Give format arguments their own allocation site so Bun Native AOT
// can track their fields separately from other vectors in the parser.
export type Vec<T>=T[];
export const Vec={new<T>():Vec<T>{return [];}};
export const FxHashMap={default<K,V>():FxHashMap<K,V>{return new Map<K,V>();}};
// Keep string payloads separate from the object payload of StmtKind.
export function literal<T>(){
  return (text:T)=>({tag:"Literal" as const,text});
}

export function placeholder<T>(){
  return (placeholder:T)=>({tag:"Placeholder" as const,placeholder});
}
