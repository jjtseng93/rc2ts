// Keep the generated Rust spelling and a call-site marker together. This
// adapter is for literal paths and integer fields only, without hygiene.
import {quoted} from "./host-numbers";

export const Span={call_site(){return "call_site" as const;}};
export class TokenStream{
  constructor(readonly source="",readonly span=Span.call_site()){}
  static from(tokens:TokenStream){return tokens;}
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
  new(span:"call_site",message:string){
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
