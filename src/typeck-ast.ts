export * from "../output/rustc_hir/src/hir.partial";
export {BinOpKind,AssignOpKind,UnOp,bin_as_str,assign_as_str,from_assign,bin_is_comparison} from "../output/rustc_ast/src/ast.partial";
export {Mutability} from "../output/rustc_ast_ir/src/lib.partial";
export type {BinOp,AssignOp} from "../output/rustc_ast/src/ast.partial";
export type {HirId} from "./lowering-hir";

// Pattern positions use discriminants, while construction still goes through
// the payload constructors exported by rustc_hir and rustc_ast.
export const StmtKind={Let:"Let",Item:"Item",Expr:"Expr",Semi:"Semi"} as const;
export const ExprKind={Lit:"Lit",Binary:"Binary",Assign:"Assign",AssignOp:"AssignOp",
  Unary:"Unary",Path:"Path",Block:"Block",Call:"Call",Tup:"Tup"} as const;
export const LitKind={Str:"Str",ByteStr:"ByteStr",Int:"Int",Float:"Float",Bool:"Bool"} as const;
export {LitIntType,LitFloatType} from "../output/rustc_ast/src/ast.partial";
