// Source-backed Rust token streams keep their explicit span or a fresh call site.
// Token hygiene and the full compiler bridge are outside this adapter.
import {quoted} from "./host-numbers";

export enum Level {Error}
export class Span{
  constructor(private readonly col=1,readonly diagnostics:Diagnostic[]=[]){
    if(!Number.isSafeInteger(col)||col<1)throw RangeError("one-based source column required");
  }
  static call_site(){return new Span();}
  unwrap(){return this;}
  column(){return this.col;}
}
export type MultiSpan=Span;
export class Diagnostic{
  private constructor(readonly span:Span,readonly level:Level,readonly message:string){}
  static spanned(span:MultiSpan,level:Level,message:string){return new Diagnostic(span,level,message);}
  emit(){this.span.diagnostics.push(this);}
}

export class TokenStream{
  constructor(readonly source="",readonly span=Span.call_site()){}
  static from(tokens:TokenStream){return tokens;}
  into(){return this;}
  toString(){return this.source;}
}
class EnvResult{
  readonly ok:boolean;
  private readonly data:string;
  constructor(text:string|undefined){
    this.ok=text!==undefined;
    this.data=text===undefined?"environment variable not found":text;
  }
  get value(){if(!this.ok)throw Error("missing variable");return this.data;}
  get error(){if(this.ok)throw Error("not an error");return this.data;}
}
export const proc_macro={
  tracked:{
    dependencies:new Map<string,string|undefined>(),
    env_var(name:string){
      const value=Reflect.get(Bun.env,name);
      const text=typeof value==="string"?String(value):undefined;
      this.dependencies.set(name,text);
      return new EnvResult(text);
    },
  },
};
export function quote(text:string){return new TokenStream(text);}
export const syn={Error:{
  new(span:Span,message:string){
    return {into_compile_error(){return new TokenStream("::core::compile_error!{"+quoted(String(message))+"}",span);}};
  },
}};

export function formatText(pattern:string,first:string,second?:string){
  let i=0;
  return pattern.replace(/\{(?::\?)?\}/g,token=>{
    const value=i++?second:first;
    if(value===undefined)throw Error("missing string argument");
    return token==="{}"?value:quoted(String(value));
  });
}
