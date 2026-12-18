import { resolve } from "node:path";

const solver=["--crate-root=rustc_next_trait_solver","--no-default-features=rustc_next_trait_solver"];
const atomic=["--crate-root=rustc_data_structures","--without-cfg=rustc_data_structures:target_has_atomic=64"];
const miri=["--crate-root=rustc_data_structures","--cfg=rustc_data_structures:miri"];
const profiles = {
  arm64: ["--arch=arm64", "--compiler-targets"],
  x64: ["--arch=x64", "--compiler-targets"],
  // Exercise the fallback implementation separately from both Linux profiles.
  fallback: ["--arch=arm64","--without-cfg=rustc_data_structures:unix","--no-default-features=rustc_codegen_gcc"],
  solverArm64: ["--arch=arm64",...solver],
  solverX64: ["--arch=x64",...solver],
  atomicArm64: ["--arch=arm64",...atomic],
  atomicX64: ["--arch=x64",...atomic],
  miriArm64: ["--arch=arm64",...miri],
  miriX64: ["--arch=x64",...miri],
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
