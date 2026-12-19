import {CompilerInput,Session,Diagnostics} from "./interface";
import {CompilerQueries,type MirBody} from "./rustc";
import {Matches,EarlyDiagCtxt} from "./session";
import type {build_session_options} from "../output/rustc_session/src/config.partial";
import {Crate} from "../output/rustc_ast/src/ast.partial";

export type Options=ReturnType<typeof build_session_options>;
export {EarlyDiagCtxt,CompilerQueries,Crate};
export {parse} from "../output/rustc_interface/src/passes.partial";

// The CLI owns physical paths, stdin and Clang. Keep the invocation's options
// and products isolated even when two embedded drivers await file reads.
export class Invocation extends Matches {
  readonly events:string[]=[];
  options?:Options;
  mir?:MirBody;
  ir?:string;
  depInfo=false;
  metadata=false;
  error?:string;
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
  private failure?:Error;
  private delayed?:Error;
  error(message:string){this.failure??=Error(message);}
  delay(message:string){this.delayed??=Error(message);}
  abort_if_errors(){if(this.failure)throw this.failure;}
  flush_delayed(){if(this.delayed && !this.failure)throw this.delayed;}
}

export class DriverSession extends Session {
  private readonly diagnostics=new DriverDiagnostics();
  constructor(readonly config:Config){
    super({input:CompilerInput.File(config.input.input!)});
  }
  override dcx(){return this.diagnostics;}
  finish_diagnostics(){this.config.input.events.push("finish_diagnostics");}
}

export type Compiler={sess:DriverSession,codegen_backend:Backend};
export type Run=(compiler:Compiler)=>Promise<void>;

class UnwindResult {
  constructor(private readonly ok:boolean,readonly err?:unknown){}
  is_ok(){return this.ok;}
}
export async function catch_unwind(f:()=>Promise<void>){
  try {await f();return new UnwindResult(true);}
  catch(err){return new UnwindResult(false,err);}
}
export function resume_unwind(err:unknown):never{throw err;}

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
    return new Linker(backend.codegen(tcx));
  }
  link(sess:DriverSession,_backend:Backend){
    sess.config.input.events.push("link");
    sess.config.input.ir=this.ir;
  }
}

export class GlobalCtxt extends CompilerQueries {
  constructor(readonly compiler:Compiler,krate:Crate){super(compiler.sess,krate);}
}

export function create_and_enter_global_ctxt(compiler:Compiler,krate:Crate,f:(tcx:GlobalCtxt)=>Linker|undefined){
  return f(new GlobalCtxt(compiler,krate));
}

export function write_dep_info(tcx:GlobalCtxt){
  const io=tcx.compiler.sess.config;
  io.input.depInfo=io.opts.output_types.paths.has("dep-info");
}

export function full_analysis(tcx:GlobalCtxt){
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
