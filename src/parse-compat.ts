import {SourceMap} from "../output/rustc_span/src/source_map.partial";
import {AttrIdGenerator} from "../output/rustc_ast/src/attr/mod.partial";
import type {Span,Symbol} from "./token-compat";
export * from "./token-compat";

// A session owns the translated source map and attribute generator. Keep
// these runtime dependencies out of the tokens and streams they depend on.
class IdentError {
  readonly error:SyntaxError;
  constructor(span:Span,private readonly diagnostics:SyntaxError[]) {
    this.error=new SyntaxError("expected identifier at byte "+span.lo);
  }
  emit() { this.diagnostics.push(this.error); }
}

export type DiagCtxtHandle=ParseSess;
class FatalDiagnostic {
  private prefix="";
  constructor(readonly span:Span,readonly message:string){}
  code(code:string){this.prefix=code+": ";}
  emit_fatal():never{throw SyntaxError(this.prefix+this.message+" at byte "+this.span.lo);}
}

export class ParseSess {
  readonly attr_id_generator=AttrIdGenerator.new();
  dcx(){return this;}
  span_bug(span:Span,message:string):never{throw Error("internal compiler error: "+message+" at byte "+span.lo);}
  struct_span_fatal(span:Span,message:string){return new FatalDiagnostic(span,message);}
  error_on_forbidden_inner_attr(span:Span):never {
    return this.struct_span_fatal(span,"an inner attribute is not permitted in this context").emit_fatal();
  }
  emit_err(diag:{span:Span,message:string}):never{
    return this.struct_span_fatal(diag.span,diag.message).emit_fatal();
  }
  create_err(diag:{span:Span,message:string}){return new SyntaxError(diag.message+" at "+diag.span.lo);}
  constructor(private readonly map=new SourceMap()){}
  source_map() { return this.map; }
  bad_case(span:Span,kw:Symbol) { this.diagnostics.push(new SyntaxError("expected "+kw+" at byte "+span.lo)); }
  readonly diagnostics:SyntaxError[]=[];
  expected_ident_found_err(span:Span) { return new IdentError(span,this.diagnostics); }
  expected_ident_found(span:Span,_recover:boolean):never { throw this.expected_ident_found_err(span).error; }
  readonly symbol_gallery = new Map<string,Span>();
}
