// Shared parser imports for the partial AST, token vocabulary and fallible calls.
export * as ast from "../output/rustc_ast/src/ast.partial";
export type {WhereClause} from "../output/rustc_ast/src/ast.partial";
export type {FieldDef} from "../output/rustc_ast/src/ast.partial";
export {TokenKind as token} from "../output/rustc_ast/src/token.partial";
export {Parser} from "../output/rustc_parse/src/parser/stmt.partial";
export {exp} from "../output/rustc_parse/src/parser/token_type.partial";
export {Ident,Span} from "./parse-compat";
export {None,type Option} from "./compat";
export type PResult<T>=T;
export function Ok<T>(value:T):PResult<T> { return value; }
export type ThinVec<T>=T[];
export const ThinVec={new<T=never>():ThinVec<T>{return [];}};
export function err():never { throw new SyntaxError("unsupported declaration syntax"); }

// Separate parser result types from token constructors for Bun native inference.
export type Box<T>=T;
export const Box=class { static new<T>(value:T):Box<T> { return value; } };
export function Some<T>(value:T):T { return value; }
export {DUMMY_NODE_ID} from "./ast";

// Both Rust closures reach the same FnMut call in parse_seq_to_before_tokens.
// A single closure body lets the native compiler resolve that call.
type TypeParser={parse_ty():import("../output/rustc_ast/src/ast.partial").Ty};
export function parseElement(kind:"Param"):(p:TypeParser)=>never;
export function parseElement(kind:"Ty"):(p:TypeParser)=>ReturnType<TypeParser["parse_ty"]>;
export function parseElement(kind:"Ty"|"Param") {
  return (p:TypeParser)=>
    kind==="Ty" ? p.parse_ty() : err();
}
