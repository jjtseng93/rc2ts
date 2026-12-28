// Both the projection and item-producing expanders must agree on exactly
// these constructors. Type checking verifies the generated table, without
// loading the target program's AST during translator bootstrap.
export const itemVariants = {
  Fn:true,
  TestBinderConstraints:true,
} satisfies Record<keyof typeof import("../output/rustc_ast/src/ast.partial").ItemKind,true>;
