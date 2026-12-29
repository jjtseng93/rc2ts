// Adapters for compiler diagnostics that return a Result instead of
// throwing out of the lexer. Tokenization still uses the translated parser.
import {source_str_to_stream as lex} from "../output/rustc_parse/src/lib.partial";
import type {TokenStream} from "../output/rustc_ast/src/tokenstream.partial";
import type {ParseSess as Session,Span} from "./parse-compat";
import type {Crate,Attribute} from "../output/rustc_ast/src/ast.partial";
export type {Crate,Attribute};
export interface Diag {emit():void}
export interface RealFileName {clone():RealFileName}
export interface FileName {
  cli_crate_attr_source_code(crate_root:RealFileName|null,src:string):string;
}
export type ParseSess<P>=Session&{
  Parser:{"new"(psess:Session,stream:TokenStream,name:string|null):P};
};
// The parser returns a single diagnostic. The lexer and the mapped
// parser return a vector. Separate these payloads for the native compiler.
export type Result<T,E>=Ok<T>|Errors<E>;
export class Errors<E>{constructor(readonly Err:E){}}
export class Ok<T>{
  constructor(readonly Ok:T){}
}
export class Err<E>{
  constructor(readonly Err:E){}
}
export class Diagnostic implements Diag{
  constructor(readonly s:Session, readonly error:SyntaxError){}
  emit(){this.s.diagnostics.push(this.error);}
}

export class Parsed<T>{
  is_ok(){return this.result instanceof Ok;}
  constructor(readonly result:Ok<T>|Err<Diag>){}
  map_err<R>(f:(err:Diag)=>R):Result<T,R>{
    const result=this.result;
    if(result instanceof Err)return new Errors(f(result.Err));
    return result;
  }
}
export function ok<T>(v:T){return new Parsed(new Ok(v));}
export function err(e:Diag){return new Parsed<never>(new Err(e));}
class Lexed{
  constructor(readonly Ok:TokenStream){}
}

export function source_str_to_stream(psess:Session,name:string,source:string,override_span:Span|null):Lexed|Errors<Diag[]>{
  try{return new Lexed(lex(psess,name,source,override_span));}
  catch(error){
    if(!(error instanceof SyntaxError))throw error;
    return new Errors([new Diagnostic(psess,error)]);
  }
}
export class Slice<T>{
  constructor(private readonly items:readonly T[]){}
  iter(){return this;}
  filter_map<U extends {}>(f:(item:T)=>U|null){
    const out:U[]=[];
    for(const item of this.items){
      const value=f(item);
      if(value!==null)out.push(value);
    }
    return out;
  }
}

// The splice expression drops its removed elements. Keep references to
// the original AttrVec alive and avoid passing an unbounded argument list.
export function attrs(krate:Crate){return new AttrVec(krate.attrs);}
class AttrVec{
  constructor(private readonly a:Attribute[]){}
  splice(start:number,end:number,items:readonly Attribute[]){
    const a=this.a;
    if(start<0||start>end||end>a.length)throw RangeError("invalid attribute range");
    if(!items.length&&start===end)return;
    const tail=a.splice(start);
    for(const item of items)a.push(item);
    for(let i=end-start;i<tail.length;i++)a.push(tail[i]);
  }
}
