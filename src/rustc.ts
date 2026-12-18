import {lowerCrate,LoweredCrate} from "./driver";
import {TyCtxt} from "./thir-cx";
import {thir_body} from "../output/rustc_mir_build/src/thir/cx/mod.partial";
import {Builder} from "../output/rustc_mir_build/src/builder/expr/into.partial";
import {FunctionCx} from "../output/rustc_codegen_ssa/src/mir/block.partial";
import {CachedLlbb} from "./codegen";

// Literal-only std shims. Both &str and Arguments use the private %slice ABI.
// Pass the explicit byte count to POSIX write, including any embedded zeros.
const runtime=`
declare i64 @write(i32, ptr, i64)
declare void @exit(i32) noreturn

define internal %slice @"core::fmt::Arguments::from_str"(%slice %s) {
  ret %slice %s
}

define internal void @write_slice(i32 %fd, %slice %s) {
entry:
  %base = extractvalue %slice %s, 0
  %len = extractvalue %slice %s, 1
  br label %loop
loop:
  %offset = phi i64 [ 0, %entry ], [ %next, %send ]
  %left = sub i64 %len, %offset
  %done = icmp eq i64 %left, 0
  br i1 %done, label %end, label %send
send:
  %p = getelementptr i8, ptr %base, i64 %offset
  %count = call i64 @write(i32 %fd, ptr %p, i64 %left)
  %next = add i64 %offset, %count
  %ok = icmp sgt i64 %count, 0
  br i1 %ok, label %loop, label %failed
failed:
  call void @exit(i32 1)
  unreachable
end:
  ret void
}

define internal void @"std::io::stdio::_print"(%slice %s) {
  call void @write_slice(i32 1, %slice %s)
  ret void
}

define internal void @"std::io::stdio::_eprint"(%slice %s) {
  call void @write_slice(i32 2, %slice %s)
  ret void
}

define i32 @main() {
  call void @rust_main()
  ret i32 0
}`;

export async function buildMir(input:string){
  const krate=await lowerCrate(input);
  if(!(krate instanceof LoweredCrate))throw Error("crate");
  if(krate.functions.length!==1)throw SyntaxError("expected one main function");
  for(const fn of krate.functions){
    if(String(fn.name)!=="main")throw SyntaxError("missing main");
    const {thir,expr}=thir_body(new TyCtxt(fn),fn.id.hir_id.owner.def_id);
    return new Builder(thir).build(expr);
  }
  throw SyntaxError("missing main");
}

export type MirBody=Awaited<ReturnType<typeof buildMir>>;
export function emitLLVM(mir:MirBody){
  const fx=new FunctionCx(mir);
  fx.codegen_block(0,fx.llbb(0));
  for(const status of fx.cached_llbbs.values()){
    if(status===CachedLlbb.None)throw Error("unvisited basic block");
  }
  return fx.cx.llmod.render("@rust_main")+runtime;
}

export async function compileRust(input:string){
  return emitLLVM(await buildMir(input));
}
if(import.meta.main){
  const [,,input]=process.argv;
  if(!input)throw Error("bun src/rustc.ts input.rs > output.ll");
  console.log(await compileRust(String(input)));
}
