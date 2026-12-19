export * from "../output/rustc_hir/src/hir.partial";
export {ItemLocalId} from "./hir-id";
export type {OwnerId,HirId} from "../output/rustc_hir_id/src/lib.partial";
export class Arena {
  alloc<T>(value:T):T{return value;}
  alloc_from_iter<T>(values:T[]):readonly T[]{return values;}
  // Keep path segments separate from expression arrays for native type inference.
  alloc_from_iter_segments<T>(values:T[]):readonly T[]{return values;}
  alloc_from_iter_stmts<T>(values:T[]):readonly T[]{return values;}
  alloc_from_iter_params(values:readonly unknown[]):readonly never[]{
    if(values.length)throw SyntaxError("parameter patterns are not lowered yet");
    return [];
  }
}
export type ImplicitSelfKind=never;
export {UnOp,BinOpKind,AssignOpKind} from "../output/rustc_ast/src/ast.partial";
