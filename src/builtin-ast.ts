export type {Expr,StrStyle} from "../output/rustc_ast/src/ast.partial";
export * as LitKind from "../output/rustc_ast/src/util/literal.partial";
export namespace token {
  export type LitKind=import("../output/rustc_ast/src/token.partial").LitKindValue;
}
