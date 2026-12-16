// Keep the upstream checkout's test layout separate from Rust name resolution.
import { resolve } from "node:path";

const program = "rustc_codegen_gcc/build_system/src/unwinding_difftest/program";
const tests = [
  "--tests", "--feature=rustc_codegen_cranelift:jit",
  "--root=rustc_codegen_*/example/*.rs",
  "--root=rustc_codegen_cranelift/scripts/*.rs",
  "--root=rustc_codegen_gcc/tests/{asm,compile,run,no_builtins}/**/*.rs",
  "--edition=rustc_codegen_gcc/example/alloc_system.rs:2015",
  "--edition=rustc_codegen_gcc/tests/compile/simd-ffi.rs:2015",
  "--extern=rustc_codegen_gcc:mini_core=rustc_codegen_gcc/example/mini_core.rs",
  "--extern=rustc_codegen_gcc:alloc_system=rustc_codegen_gcc/example/alloc_system.rs",
  "--extern=rustc_codegen_cranelift:mini_core=rustc_codegen_cranelift/example/mini_core.rs",
  `--fragments=${program}/prelude.rs,${program}/main.rs`,
];

const profiles = {
  arm64: ["--arch=arm64", ...tests],
  x64: ["--arch=x64", ...tests],
  // Exercise the fallback implementation separately from both Linux profiles.
  fallback: ["--arch=arm64","--without-cfg=rustc_data_structures:unix"],
};

if (import.meta.main) {
  const reports = new Map<string,unknown>();
  let outside: string[] | undefined;
  let files = 0;
  for (const [name,profile] of Object.entries(profiles)) {
    // Isolate module caches and free each graph before starting the next one.
    const child=Bun.spawn([process.execPath,resolve(import.meta.dir,"import-audit.ts"),
      "--json", ...profile, ...Bun.argv.slice(2)],{stdout:"pipe",stderr:"inherit"});
    const result=await new Response(child.stdout).json() as Awaited<ReturnType<typeof import("./import-audit").auditTree>>;
    const status=await child.exited;
    if (status!==0 && status!==1) throw new Error(name+" audit failed");
    if (status) process.exitCode=1;
    reports.set(name,result);
    files=result.syntax.files;
    const missing=new Set<string>(result.outside);
    outside=outside?.filter(file=>missing.has(file)) ?? [...missing];
    console.error(name,result.graph);
  }
  if (outside?.length) process.exitCode=1;
  console.log(JSON.stringify({files,covered:files-(outside?.length ?? 0),outside,profiles:Object.fromEntries(reports)}));
}
