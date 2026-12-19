import {lowerParsed,LoweredCrate} from "./driver";
import {Session,CompilerInput} from "./interface";
import {parse} from "../output/rustc_interface/src/passes.partial";
import {Crate} from "../output/rustc_ast/src/ast.partial";
import {QueryStack} from "./query";
import {TyCtxt} from "./thir-cx";
import {thir_body} from "../output/rustc_mir_build/src/thir/cx/mod.partial";
import {Builder} from "../output/rustc_mir_build/src/builder/expr/into.partial";
import {KnownPanicsLint} from "../output/rustc_mir_transform/src/known_panics_lint.partial";
import {Body,TyCtxt as LintContext} from "./known-panics";
import {FunctionCx} from "../output/rustc_codegen_ssa/src/mir/block.partial";
import {overflow_checks} from "../output/rustc_session/src/session.partial";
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

function mirProvider(krate:LoweredCrate,sess:Session){
  if(!(krate instanceof LoweredCrate))throw Error("crate");
  if(krate.functions.length!==1)throw SyntaxError("expected one main function");
  for(const fn of krate.functions){
    if(String(fn.name)!=="main")throw SyntaxError("missing main");
    const {thir,expr}=thir_body(new TyCtxt(fn),fn.id.hir_id.owner.def_id);
    const mir=new Builder(thir,overflow_checks(sess)).build(expr);
    new KnownPanicsLint().run_lint(new LintContext(),new Body(mir,fn.id.hir_id));
    return mir;
  }
  throw SyntaxError("missing main");
}

export type MirBody=ReturnType<typeof mirProvider>;
export function emitLLVM(mir:MirBody){
  const fx=new FunctionCx(mir);
  const cache=fx.cached_llbbs;
  for(let bb=0;bb<mir.basic_blocks.raw.length;bb++){
    if(cache.get(bb)!==CachedLlbb.Skip)fx.codegen_block(bb,fx.llbb(bb));
  }
  for(const status of fx.cached_llbbs.values()){
    if(status===CachedLlbb.None)throw Error("unvisited basic block");
  }
  return fx.cx.llmod.render("@rust_main")+runtime;
}

export class CompilerQueries {
  private readonly stack=new QueryStack();
  private hir?:LoweredCrate;
  private mir?:MirBody;
  private ir?:string;
  constructor(readonly sess:Session,readonly krate:Crate){}
  resolver_for_lowering():LoweredCrate{
    if(this.hir)return this.hir;
    this.stack.enter("resolver_for_lowering");
    try{return this.hir=lowerParsed(this.sess,this.krate);}
    catch(error){return this.stack.abort(error);}
    finally{this.stack.leave();}
  }
  mir_built():MirBody{
    if(this.mir)return this.mir;
    this.stack.enter("mir_built");
    try{return this.mir=mirProvider(this.resolver_for_lowering(),this.sess);}
    catch(error){return this.stack.abort(error);}
    finally{this.stack.leave();}
  }
  codegen():string{
    if(this.ir!==undefined)return this.ir;
    this.stack.enter("codegen");
    try{return this.ir=emitLLVM(this.mir_built());}
    catch(error){return this.stack.abort(error);}
    finally{this.stack.leave();}
  }
}

async function queries(input:string){
  const sess=new Session({input:CompilerInput.File(input)});
  const krate=await parse(sess);
  if(!(krate instanceof Crate))throw Error("crate");
  return new CompilerQueries(sess,krate);
}
export async function buildMir(input:string){
  const tcx=await queries(input);
  if(!(tcx instanceof CompilerQueries))throw Error("queries");
  return tcx.mir_built();
}
export async function compileRust(input:string){
  const tcx=await queries(input);
  if(!(tcx instanceof CompilerQueries))throw Error("queries");
  return tcx.codegen();
}
if(import.meta.main){
  const [,,input]=process.argv;
  if(!input)throw Error("bun src/rustc.ts input.rs > output.ll");
  console.log(await compileRust(String(input)));
}
