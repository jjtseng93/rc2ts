// Keep the upstream checkout's test layout separate from Rust name resolution.
const program = "rustc_codegen_gcc/build_system/src/unwinding_difftest/program";
export const compilerTargets = [
  "--tests", "--feature=rustc_codegen_cranelift:jit",
  "--root=rustc_codegen_*/example/*.rs",
  // Match the GCC master branch invocations in build_system/src/test.rs.
  "--feature=rustc_codegen_gcc/example/alloc_system.rs:master",
  "--feature=rustc_codegen_gcc/example/std_example.rs:master",
  "--root=rustc_codegen_cranelift/scripts/*.rs",
  "--root=rustc_codegen_gcc/tests/{asm,compile,run,no_builtins}/**/*.rs",
  "--edition=rustc_codegen_gcc/example/alloc_system.rs:2015",
  "--edition=rustc_codegen_gcc/tests/compile/simd-ffi.rs:2015",
  "--extern=rustc_codegen_gcc:mini_core=rustc_codegen_gcc/example/mini_core.rs",
  "--extern=rustc_codegen_gcc:alloc_system=rustc_codegen_gcc/example/alloc_system.rs",
  "--extern=rustc_codegen_cranelift:mini_core=rustc_codegen_cranelift/example/mini_core.rs",
  `--fragments=${program}/prelude.rs,${program}/main.rs`,
];
