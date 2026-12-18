import {ParseSess} from "./parse-compat";
import {Parser} from "../output/rustc_parse/src/parser/item.partial";
import type {Crate} from "../output/rustc_ast/src/ast.partial";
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

export class Session {
  readonly psess=new ParseSess();
  readonly opts={unstable_opts:{crate_attr:[] as string[]}};
  readonly timings=new Map<string,number>();
  constructor(readonly io:{input:CompilerInput}) {}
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
