import {ProgramRuntime} from "./program-args";
import {SourceMap} from "../output/rustc_span/src/source_map.partial";
import {lowerAggregates} from "./aggregate";
import {UnstableOptions,CodegenOptions} from "./session";
export type {bool} from "./compat";
import {ParseSess} from "./parse-compat";
import {Parser} from "../output/rustc_parse/src/parser/item.partial";
import type {Crate} from "../output/rustc_ast/src/ast.partial";
import type {Span} from "./parse-compat";

export * as ast from "../output/rustc_ast/src/ast.partial";
export {None} from "./compat";
export {StripTokens} from "../output/rustc_parse/src/lexer/mod.partial";
export {new_parser_from_file,new_parser_from_source_str} from "../output/rustc_parse/src/lib.partial";

export enum Input {File,Str}
export class CompilerInput {
  private constructor(readonly kind:Input,readonly file:string,readonly input:string) {}
  static File(path:string) {return new CompilerInput(Input.File,path,"");}
  static Str(name:string,input:string) {return new CompilerInput(Input.Str,name,input);}
  file_name(_sess:Session) {return this.file;}
}

type SessionOptions={unstable_opts:UnstableOptions,cg:CodegenOptions,debug_assertions:boolean};
class CrateSourceMap extends SourceMap {
  dispatch=new ProgramRuntime();
  override new_source_file(filename:string,src:string){
    return super.new_source_file(filename,lowerAggregates(src,this.dispatch,filename));
  }
}

import {verbose_internals} from "../output/rustc_session/src/session.partial";
export class Session {
  verbose_internals(){return verbose_internals(this);}
  private readonly diagnostics=new Diagnostics();
  dcx(){return this.diagnostics;}
  readonly files=new CrateSourceMap();
  readonly psess=new ParseSess(this.files);
  readonly timings=new Map<string,number>();
  constructor(readonly io:{input:CompilerInput},readonly opts:SessionOptions={
    unstable_opts:new UnstableOptions(),cg:new CodegenOptions(),debug_assertions:true
  }) {}
  async time<T>(label:string,run:()=>Promise<T>):Promise<T> {
    const start=performance.now();
    try {return await run();}
    finally {this.timings.set(label,performance.now()-start);}
  }
}

// Parser errors already throw. Verify the value after the async file boundary.
export function unwrap_or_emit_fatal(parser:Parser) {
  if(!(parser instanceof Parser))throw SyntaxError("expected parser");
  return parser;
}

// The initial session has no -Zcrate-attr. Reject the option until attribute
// parsing is available, so an explicit attribute is never silently dropped.
export const rustc_builtin_macros={cmdline_attrs:{
  inject(_krate:Crate,_psess:ParseSess,_root:string|null,attrs:string[]) {
    if(attrs.length)throw Error("unsupported -Zcrate-attr");
  }
}};

class Diagnostic {
  constructor(private readonly span:Span,private message:string){}
  with_span_label(span:Span,msg:string){
    this.message+=" ("+msg+" at "+span.lo+")";
    return this;
  }
  note(message:string){this.message+=" — "+message;}
  emit_err(){return new SyntaxError(this.message+" at "+this.span.hi);}
}
export class Diagnostics {
  readonly errors:SyntaxError[]=[];
  emit_err(diag:{span:Span,message:string}){
    const error=this.create_err(diag);
    this.errors.push(error);
    return error;
  }
  create_err(diag:{span:Span,message:string}){return SyntaxError(diag.message+" at byte "+diag.span.lo);}
  struct_span_err(span:Span,msg:string){return new Diagnostic(span,msg);}
  span_err(span:Span,msg:string){return this.struct_span_err(span,msg).emit_err();}
}
