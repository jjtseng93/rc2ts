import {fileValuesLLVM,fileRecordsLLVM} from "./file-values-llvm";
import {fileSlicesLLVM,requiredArgLLVM,scalarVectorsLLVM} from "./file-slices-llvm";
import {fileFloatLLVM} from "./file-float-llvm";
import {fileQueueLLVM} from "./file-queue-llvm";
import {parseSizeLLVM,debugLLVM} from "./file-debug-llvm";
import {filePathLLVM} from "./file-path-llvm";
import {fileCharsLLVM} from "./file-chars-llvm";
import {fileBufferLLVM,readLineLLVM} from "./file-buffer-llvm";
import {fileBytesLLVM} from "./file-bytes-llvm";
import {fileReaderLLVM,fileTerminationLLVM,byteCharLLVM} from "./file-reader-llvm";
import {fileUnicodeLLVM} from "./file-unicode-llvm";
import type {LibraryLoader} from "./package-library";
import type {ModuleLoader} from "./tool-modules";
import {ProgramRuntime} from "./program-args";
import {fileLLVM} from "./file-llvm";
import {Signature} from "./scalar";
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
import {BindingPat} from "./hir";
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

`;
function mainBody(prefix:string){return `
  call void @rust_main()
${prefix?'  call void @"crate::'+prefix+'cleanup"()\n':""}  ret i32 0
}`;}

type SingleBody=ReturnType<Builder<unknown>["build"]>;
export type MirBody=SingleBody & {siblings?:SingleBody[],runtime?:ProgramRuntime};

function mirProvider(krate:LoweredCrate,sess:Session):MirBody{
  if(!(krate instanceof LoweredCrate))throw Error("crate");
  const siblings:SingleBody[]=[];
  let main:MirBody|undefined;
  for(const fn of krate.functions){
    const sig=fn.signatures!.get("crate::"+fn.name)!;
    if(!(sig instanceof Signature))throw TypeError();
    if(fn.name==="main" && (sig.inputs.length || sig.output!=="()"))throw SyntaxError("E0580: invalid main signature");
    const {thir,expr}=thir_body(new TyCtxt(fn),fn.id.hir_id.owner.def_id);
    const builder=new Builder(thir,overflow_checks(sess),sig.output);
    builder.functionName=fn.name;
    builder.signatures=fn.signatures!;
    for(let i=0;i<fn.body.params.length;i++){
      const pat=fn.body.params[i].pat.kind;
      builder.local_decls.push(sig.inputs[i]);
      if(pat instanceof BindingPat)builder.var_indices.set(pat.binding_id.local_id.index(),i+1);
    }
    const mir=builder.build(expr);
    new KnownPanicsLint().run_lint(new LintContext(),new Body(mir,fn.id.hir_id,sig.inputs.length));
    if(fn.name==="main")main=mir;
    else siblings.push(mir);
  }
  if(!main)throw SyntaxError("missing main");
  main.siblings=siblings;
  main.runtime=sess.files.dispatch;
  return main;
}

export function emitLLVM(body:MirBody,dispatch=body.runtime??new ProgramRuntime()){
  const declarations=new Set<string>();
  let code="",index=0;
  const bodies:SingleBody[]=[body];
  if(body.siblings)for(const fn of body.siblings)bodies.push(fn);
  for(const mir of bodies){
    const virtual=dispatch.calls.get(mir.functionName);
    if(virtual){
      code+=virtual.llvm(mir.functionName);
      continue;
    }
    const fx=new FunctionCx(mir);
    const module=fx.cx.llmod;
    module.prefix=index?"f"+index+".":"";
    fx.initArguments();
    const cache=fx.cached_llbbs;
    for(let bb=0;bb<mir.basic_blocks.raw.length;bb++){
      if(cache.get(bb)!==CachedLlbb.Skip)fx.codegen_block(bb,fx.llbb(bb));
    }
    for(const status of fx.cached_llbbs.values()){
      if(status===CachedLlbb.None)throw Error("unvisited basic block");
    }
    for(const decl of module.declarations)declarations.add(decl);
    code+=module.render(fx.symbol,fx.signature,false);
    index++;
  }
  let header="%slice = type { ptr, i64 }\n";
  for(const decl of declarations)header+=decl+"\n";
  const files=dispatch.filePrefix;
  let support="";
  if(files){
    support=fileLLVM(files,dispatch.targetOS,header.includes("declare i32 @snprintf("))+
      fileValuesLLVM(files)+fileSlicesLLVM(files)+fileRecordsLLVM(files,dispatch.fileRecords);
    if(dispatch.fileLowercase)support+=fileUnicodeLLVM(files);
    const features=dispatch.fileFeatures;
    support+=fileBytesLLVM(files,features,dispatch.byteLiterals);
    if(features.has("char_count")||features.has("char_take")||features.has("char_at")||features.has("char_vec")||features.has("slice")||
       features.has("char_next")||features.has("char_code"))
      support+=fileCharsLLVM(files);
    if(features.has("buffer")||features.has("format_number"))support+=fileBufferLLVM(files);
    if(features.has("canonicalize")||features.has("is_relative")||features.has("metadata"))
      support+=filePathLLVM(files,dispatch.targetOS,dispatch.targetArch);
    support+=scalarVectorsLLVM(files,features);
    if(features.has("queue_new"))support+=fileQueueLLVM(files,header.includes("declare void @llvm.memset.p0.i64("));
    if(features.has("parse_size"))support+=parseSizeLLVM(files);
    if(features.has("arg_required"))support+=requiredArgLLVM(files);
    if(features.has("parse_f64")||features.has("ok_f64")||features.has("f64_value")||features.has("expect_f64"))
      support+=fileFloatLLVM(files,features.has("parse_f64"),header.includes("declare double @strtod("));
    const quote=features.has("arg_required")&&features.has("report");
    if(features.has("vec_debug")||features.has("quoted")||quote)support+=debugLLVM(files);
    support+=features.has("file_open")?fileReaderLLVM(files,dispatch.targetOS):
      "define internal void @io.close_readers() { ret void }\n";
    if(features.has("read_line"))support+=readLineLLVM(files);
    if(features.has("report"))support+=fileTerminationLLVM(files,features.has("parse_f64"),quote);
    if(features.has("byte_char"))support+=byteCharLLVM(files);
  }
  return header+code+runtime+support+dispatch.entry()+mainBody(files);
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
    try{return this.ir=emitLLVM(this.mir_built(),this.sess.files.dispatch);}
    catch(error){return this.stack.abort(error);}
    finally{this.stack.leave();}
  }
}

async function queries(input:string,loadLibrary?:LibraryLoader,loadModules?:ModuleLoader){
  const sess=new Session({input:CompilerInput.File(input)});
  sess.files.dispatch.loadLibrary=loadLibrary;
  sess.files.dispatch.loadModules=loadModules;
  const krate=await parse(sess);
  if(!(krate instanceof Crate))throw Error("crate");
  return new CompilerQueries(sess,krate);
}
export async function buildMir(input:string,loadLibrary?:LibraryLoader,loadModules?:ModuleLoader){
  const tcx=await queries(input,loadLibrary,loadModules);
  if(!(tcx instanceof CompilerQueries))throw Error("queries");
  return tcx.mir_built();
}
export async function compileRust(input:string,loadLibrary?:LibraryLoader,loadModules?:ModuleLoader){
  const tcx=await queries(input,loadLibrary,loadModules);
  if(!(tcx instanceof CompilerQueries))throw Error("queries");
  return tcx.codegen();
}
if(import.meta.main){
  const [,,input]=process.argv;
  if(!input)throw Error("bun src/rustc.ts input.rs > output.ll");
  console.log(await compileRust(String(input)));
}
