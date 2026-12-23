// Shared parser imports for the partial AST, token vocabulary and fallible calls.
export * as ast from "../output/rustc_ast/src/ast.partial";
export type {WhereClause} from "../output/rustc_ast/src/ast.partial";
export type {FieldDef} from "../output/rustc_ast/src/ast.partial";
export {TokenKind as token} from "../output/rustc_ast/src/token.partial";
export {Parser} from "../output/rustc_parse/src/parser/stmt.partial";
export {exp} from "../output/rustc_parse/src/parser/token_type.partial";
export {Ident,Span} from "./parse-compat";
export {None,type Option,type bool} from "./compat";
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

export {Decl,parseElement} from "./parse-element";
