// Resolve a syn handler's type, value and macro namespaces independently.
// A glob is permission to look a name up, never evidence of its origin.
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import type {RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {rustTokens} from "./rust";
import {syntaxDependency} from "./syn-derive";
import {need} from "./traversal-model";
import type {Use} from "./use";

const routes=new Map<string,[string,string]>([
  ["Parse",["syn::parse","trait"]],["ParseStream",["syn::parse","type"]],
  ["Attribute",["syn","struct"]],["Visibility",["syn","enum"]],["Expr",["syn","enum"]],
  ["Meta",["syn","enum"]],["MetaNameValue",["syn","struct"]],["Result",["syn","type"]],
  ["Lit",["syn","enum"]],["LitInt",["syn","struct"]],["LitStr",["syn","struct"]],
  ["Ident",["syn","fn"]],["Token",["syn","macro"]],["braced",["syn","macro"]],
  ["parse_macro_input",["syn","macro"]],["quote",["quote","macro"]],
  ["Span",["proc_macro2","struct"]],["TokenStream",["proc_macro2","struct"]]
]);
const signatures=new Map<string,Row>([
  ["Parse",["pub trait Parse: Sized { fn parse(input:ParseStream)->Result<Self>;"]],
  ["ParseStream",["pub type ParseStream<'a>=&'a ParseBuffer<'a>;", "pub fn parse<T:Parse>(&self)->Result<T>"]],
  ["Result",["pub type Result<T> = core::result::Result<T, Error>;"]],
  ["Attribute",["pub fn parse_outer(input:ParseStream)->Result<Vec<Self>>","pub fn path(&self)->&Path"]],
  ["Meta",["NameValue(MetaNameValue)"]],["MetaNameValue",["pub value: Expr"]],
  ["Expr",["Lit(ExprLit)"]],["Lit",["Str(LitStr)","Int(LitInt)"]],
  ["Span",["pub fn call_site()->Self"]]
]);
export class SynApi {
  readonly imports=new Set<string>();
  private readonly packages=new Map<string,string>();
  private readonly checked=new Set<string>();
  constructor(readonly scope:RecordScope,uses:Use[]){
    for(const u of uses){
      const path=u.path.join("::");
      need(!u.vis&&!u.extern&&!u.selfImport,"unsupported syntax reexport");
      if(u.glob){
        need(path==="syn"||path==="syn::parse","unsupported syntax glob "+path);
        this.check(path==="syn"?"syn::Attribute":"syn::parse::Parse");
      }else{
        need(u.local===u.path.at(-1),"renamed syntax import");
        if(path==="proc_macro::TokenStream")this.stream([u.local]);
        else{
          const def=routes.get(u.local);
          need(def&&def[0]+"::"+u.local===path,"unsupported syntax import "+path);
          this.check(u.local);
        }
      }
    }
  }
  check(id:string){
    if(this.checked.has(id))return;
    const path=id.split("::"),key=path.at(-1)!,def=routes.get(key);
    need(def,"unsupported syntax name "+id);
    const route=def[0]+"::"+key;
    need(path.length===1||id===route,"noncanonical syntax path "+id);
    const found=this.scope.find(path);
    // syn also defines lookahead functions in the value namespace. Require
    // the actual type declaration in that same selected package.
    const lookahead=found?.kind==="fn"&&["Lit","LitStr","LitInt"].includes(key);
    const expected=syntaxDependency(this.scope,route,lookahead?"fn":def[1]);
    if(lookahead){
      const tokens=expected.owner.packageTokens?.();
      need(tokens?.some((w,i)=>w==="pub"&&tokens[i+1]===def[1]&&tokens[i+2]===key),"missing literal type "+key);
    }
    need(sameBinding(found,expected),"shadowed syntax name "+id);
    for(const sig of signatures.get(key)??[]){
      const row=expected.owner.packageTokens?.(),pattern=rustTokens(sig);
      need(row?.some((t,i)=>t===pattern[0]&&pattern.every((x,k)=>x===row[i+k])),"unverified syntax signature "+key);
    }
    if(def[1]==="macro"){
      const m=this.scope.macro(path);
      need(m?.owner===expected.owner&&m.name===key,"shadowed syntax macro "+id);
      const calls=(pattern:string,...symbols:string[])=>m.rules.some(rule=>
        shape(rule.pattern,pattern)&&symbols.every(token=>rule.expansion.includes(token)));
      if(key==="braced")need(calls("$@content:ident in $@input:expr","parse_braces","Err","return"),"invalid braced grammar");
      if(key==="parse_macro_input")need(calls("$@input:ident as $@ty:ty","parse","to_compile_error","return"),"invalid input grammar");
      if(key==="quote")need(calls("$($@word:tt)*","quote_each_token"),"invalid quote grammar");
    }
    const pkg=def[0].split("::")[0],version=expected.owner.registry!;
    need(!this.packages.has(pkg)||this.packages.get(pkg)===version,"mixed syntax dependencies");
    this.packages.set(pkg,version);
    this.checked.add(id);
  }
  token(word:string){
    this.check("Token");
    const m=this.scope.macro(["Token"]);
    need(m?.rules.some(r=>r.pattern.length===1&&r.pattern[0]===word&&shape(r.expansion,"$crate::token::@id")),
      "missing syntax token "+word);
  }
  stream(path:Row){
    const b=this.scope.find(path);
    need(b?.external==="proc_macro::TokenStream"&&b.kind==="struct"&&!b.owner.local,"unverified proc_macro stream");
    this.imports.add("TokenStream");
  }
  standard(key:string){
    need(this.scope.prelude(key)&&!this.scope.find([key])&&!this.scope.macro([key]),"shadowed prelude "+key);
  }
  use(id:string){
    this.imports.add(id);
    return id;
  }
}
