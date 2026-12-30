import type {LibraryLoader} from "./package-library";
import type {ModuleLoader} from "./tool-modules";
import {File} from "./source";
import {CompilerInput,Session,Diagnostics} from "./interface";
import {CompilerQueries,type MirBody} from "./rustc";
import {Matches,EarlyDiagCtxt} from "./session";
import type {build_session_options} from "../output/rustc_session/src/config.partial";
import {parse as parse_session} from "../output/rustc_interface/src/passes.partial";
import {Crate} from "../output/rustc_ast/src/ast.partial";

export type Options=ReturnType<typeof build_session_options> & {trimmed_def_paths?:boolean};
export {EarlyDiagCtxt,CompilerQueries,Crate};
export async function parse(sess:DriverSession){
  const request=sess.config.input;
  request.events.push("parse");
  if(request.input==="-"){
    const bytes=new Uint8Array(await new Response(Bun.stdin).arrayBuffer());
    const stdin=String(await new File(bytes).read_to_string());
    request.stdin=stdin;
    sess.session.io.input=CompilerInput.Str("rust_out.rs",stdin);
  }
  return await parse_session(sess.session);
}

// The CLI owns physical paths and Clang. Keep the invocation's options
// and products isolated even when two embedded drivers await file reads.
export class Invocation extends Matches {
  warn_unspecified_edition=false;
  readonly events:string[]=[];
  trace=false;
  entry?:Error;
  stdin?:string;
  options?:Options;
  mir?:MirBody;
  ir?:string;
  depInfo=false;
  loadLibrary?:LibraryLoader;
  loadModules?:ModuleLoader;
  dependencies:string[]=[];
  targetOS:string=process.platform;
  targetArch:string=process.arch;
  metadata=false;
  constructor(emit:string[],readonly input:string|undefined,edition?:string,crate_name?:string,
    readonly output_file?:string,readonly output_dir?:string){
    super(emit,edition,crate_name);
  }
}
// Rust main() takes no parameters. The synchronous entry consumes its
// argument vector before the first await. No session state lives here while
// parsing or emitting. Preserve an outer launch across nested synchronous calls.
let pending:Invocation|undefined;
export function invoke(input:Invocation,main:()=>Promise<number>){
  const outer=pending;
  pending=input;
  try{return main();}
  finally{pending=outer;}
}
export function raw_args(_dcx:EarlyDiagCtxt){
  const request=pending;
  pending=undefined;
  if(!request)throw Error("driver entry requires a compiler invocation");
  if(request.trace)request.entry=new Error("compiler entry");
  request.events.push("raw_args");
  return request;
}

export interface CompilerIO {
  input:Invocation;
  output_file?:string;
  output_dir?:string;
}
export interface Config extends CompilerIO {
  opts:Options;
  psess_created?:(psess:Session["psess"])=>void;
  track_state?:(sess:DriverSession)=>void;
  make_codegen_backend?:(opts:Options)=>Backend;
}

class DriverDiagnostics extends Diagnostics {
  fatal(message:string):never{throw Error(message);}
  private failure?:Error;
  private delayed?:Error;
  error(message:string){this.failure??=Error(message);}
  delay(message:string){this.delayed??=Error(message);}
  abort_if_errors(){if(this.failure)throw this.failure;}
  flush_delayed(){if(this.delayed && !this.failure)throw this.delayed;}
}

export class DriverSession {
  readonly session:Session;
  get psess(){return this.session.psess;}
  private readonly diagnostics=new DriverDiagnostics();
  constructor(readonly config:Config){
    this.session=new Session({input:CompilerInput.File(config.input.input??"")},config.opts);
    const runtime=this.session.files.dispatch;
    runtime.loadLibrary=config.input.loadLibrary;
    runtime.loadModules=config.input.loadModules;
    runtime.targetOS=config.input.targetOS;
    runtime.targetArch=config.input.targetArch;
    config.input.dependencies=runtime.fileDependencies;
  }
  dcx(){return this.diagnostics;}
  finish_diagnostics(){this.config.input.events.push("finish_diagnostics");}
}

export type Compiler={sess:DriverSession,codegen_backend:Backend};
export type Run=(compiler:Compiler)=>Promise<void>;

export class UnwindResult {
  private ok=true;
  private error?:unknown;
  err(err:unknown){this.ok=false;this.error=err;}
  is_ok(){return this.ok;}
  resume_unwind():never{throw this.error;}
}

export function catch_unwind(){return new UnwindResult();}
export function resume_unwind(res:UnwindResult):never{return res.resume_unwind();}
export function build_early_session(opts:Options){return opts;}
export function build_session(early_sess:Options,codegen_backend_init:Backend,io:CompilerIO){
  io.input.options=early_sess;
  return new DriverSession({opts:early_sess,input:io.input,output_dir:io.output_dir,output_file:io.output_file});
}

export function get_codegen_backend(_opts:Options){return new Backend();}

export class Backend {
  private needsIR=false;
  init(opts:Options):[Backend,undefined]{
    for(const kind of opts.output_types.paths.keys()){
      if(kind!=="mir" && kind!=="metadata" && kind!=="dep-info" && kind!=="ts")this.needsIR=true;
    }
    // Target features are left to Clang in the current POSIX backend.
    return [this,undefined];
  }
  codegen(tcx:CompilerQueries){return this.needsIR?tcx.codegen():undefined;}
}

export class Linker {
  constructor(private ir:string|undefined){}
  static codegen_and_build_linker(tcx:GlobalCtxt,backend:Backend,_metadata:void){
    tcx.compiler.sess.config.input.events.push("codegen");
    return new Linker(backend.codegen(tcx.queries));
  }
  link(sess:DriverSession,_backend:Backend){
    sess.config.input.events.push("link");
    sess.config.input.ir=this.ir;
  }
}

export class GlobalCtxt {
  readonly queries:CompilerQueries;
  resolver_for_lowering(){
    this.compiler.sess.config.input.events.push("resolver_for_lowering");
    return this.queries.resolver_for_lowering();
  }
  mir_built(){return this.queries.mir_built();}
  constructor(readonly compiler:Compiler,krate:Crate){this.queries=new CompilerQueries(compiler.sess.session,krate);}
}

export function create_and_enter_global_ctxt(compiler:Compiler,krate:Crate,f:(tcx:GlobalCtxt)=>Linker|undefined){
  return f(new GlobalCtxt(compiler,krate));
}

export function write_dep_info(tcx:GlobalCtxt){
  const io=tcx.compiler.sess.config;
  io.input.depInfo=io.opts.output_types.paths.has("dep-info");
}

export function full_analysis(tcx:GlobalCtxt){
  tcx.compiler.sess.config.input.events.push("full_analysis");
  // Phase 1 checks only the supported main signature and lowered body.
  tcx.mir_built();
}

export function emit_mir(tcx:GlobalCtxt){
  tcx.compiler.sess.config.input.mir=tcx.mir_built();
}

export function finish_and_emit_metadata(tcx:GlobalCtxt){
  const io=tcx.compiler.sess.config;
  io.input.metadata=io.opts.output_types.paths.has("metadata");
}

export {build_session_options} from "../output/rustc_session/src/config.partial";
export {OutputType} from "./session";
export function handle_options(dcx:EarlyDiagCtxt,args:Invocation){
  args.events.push("handle_options");
  if(args.crate_name && !/^[\p{L}\p{N}_]+$/u.test(args.crate_name))dcx.early_fatal("invalid crate name: "+args.crate_name);
  return args;
}
export function make_input(_dcx:EarlyDiagCtxt,matches:Invocation){
  matches.events.push("make_input");
  return matches;
}
export function make_output(matches:Invocation):[string|undefined,string|undefined]{
  return [matches.output_dir,matches.output_file];
}
export async function catch_fatal_errors(f:()=>Promise<void>){
  try{await f();return true;}
  catch(error){
    console.error("error:",String(error).replace(/^([A-Za-z]*Error): /,""));
    return false;
  }
}
export {run_compiler} from "../output/rustc_interface/src/interface.partial";
