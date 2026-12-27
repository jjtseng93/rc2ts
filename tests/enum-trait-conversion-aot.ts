import {IntoDiagArg,ResolvingRestrictionKind} from "../output/rustc_ast_lowering/src/diagnostics";

for(const kind of [ResolvingRestrictionKind.Impl,ResolvingRestrictionKind.Mut])
  console.log(IntoDiagArg.full_string(kind).v0);
