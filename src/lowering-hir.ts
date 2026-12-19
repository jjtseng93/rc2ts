export * from "../output/rustc_hir/src/hir.partial";
export {ItemLocalId} from "./hir-id";
export type {OwnerId,HirId} from "../output/rustc_hir_id/src/lib.partial";
import {Decl,Parameter} from "./parse-element";
export function parameters(decl:import("../output/rustc_ast/src/ast.partial").FnDecl){
  if(!(decl instanceof Decl) && !decl.inputs.length)return [];
  const params:Parameter[]=[];
  for(const param of decl.inputs){
    if(!(param instanceof Parameter))throw SyntaxError("invalid parameter");
    params.push(param);
  }
  return params;
}
export class Arena {
  alloc<T>(value:T):T{return value;}
  alloc_from_iter<T>(values:T[]):readonly T[]{return values;}
  // Keep path segments separate from expression arrays for native type inference.
  alloc_from_iter_segments<T>(values:T[]):readonly T[]{return values;}
  alloc_from_iter_stmts<T>(values:T[]):readonly T[]{return values;}
  alloc_from_iter_params<T>(values:readonly T[]):readonly T[]{
    for(const param of values)if(!param || typeof param!=="object" || !("pat" in param))throw SyntaxError("invalid parameter");
    return values;
  }
}
export type ImplicitSelfKind=never;
export {UnOp,BinOpKind,AssignOpKind} from "../output/rustc_ast/src/ast.partial";
