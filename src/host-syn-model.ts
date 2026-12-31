// Host API for source-backed syn::Parse data models. Only parser-generated
// failures are converted to syn::Error. Other exceptions must propagate.
import {quoted as escaped} from "./host-numbers";
import {Buffer,Cursor,ParseFailure} from "./host-syn-buffer";
import {File,type ItemMacro as FileMacro,macroItems,parseModule} from "./host-syn-file";
import {LitStr,ParseStream,SourceBuffer,type Parser} from "./host-syn-input";
import {Span,TokenStream} from "./host-syn-stream";
export {Span,TokenStream,quote,proc_macro} from "./host-syn-stream";
export {Expr,Ident,Macro,LitStr,type Option,ParseStream,Punctuated,type Token,braced} from "./host-syn-input";
export {assert_eq} from "./std-checked";
export {expect_panic} from "./std-panic";
export function quoted(text:string){return escaped(String(text));}

class SyntaxDiagnostic {
  constructor(readonly span:Span,readonly message:string){}
  to_compile_error(){return new TokenStream("::core::compile_error!{"+quoted(this.message)+"}",this.span);}
  toString(){return this.message;}
}
class FileResult {
  constructor(readonly file:File|null,readonly error:SyntaxDiagnostic|null){}
  unwrap(){
    if(!this.file)throw SyntaxError(String(this.error));
    return this.file;
  }
}
type Result<T>={ok:true;value:T}|{ok:false;error:SyntaxDiagnostic};
function parse_module(input:TokenStream){
  const errors=new ParseFailure();
  try{return new FileResult(parseModule(new Cursor(new Buffer(String(input.toString()),errors))),null);}
  catch(error){
    const message=errors.take();
    if(!message||error!==message)throw error;
    return new FileResult(null,new SyntaxDiagnostic(input.span,message));
  }
}
function parse2<T>(input:TokenStream,parser:Parser<T>):Result<T>{
  const errors=new ParseFailure();
  let source:SourceBuffer|undefined;
  try{
    source=SourceBuffer.from(input,errors);
    const stream=new ParseStream(source);
    const value=parser(stream);
    stream.finish();
    return {ok:true,value};
  }catch(error){
    const message=errors.take();
    if(!message||error!==message)throw error;
    const diagnostic=new SyntaxDiagnostic(source?.span(errors.position)??input.span,message);
    return {ok:false,error:diagnostic};
  }
}
function parse_file(input:string,bounds:readonly (readonly number[])[]){
  const errors=new ParseFailure();
  try{return new FileResult(macroItems(input,bounds,errors),null);}
  catch(error){
    const message=errors.take();
    if(!message||error!==message)throw error;
    return new FileResult(null,new SyntaxDiagnostic(Span.call_site(),message));
  }
}
function parse_quote(input:string){
  const cursor=new Cursor(new Buffer(input,new ParseFailure()));
  const path=cursor.path();
  cursor.finish();
  return path;
}
export const syn={parse2,parse_file,parse_quote,parse_module,Error:{
  new(span:Span,message:string){return new SyntaxDiagnostic(span,message);},
  new_spanned(item:{site:Span},message:string){return new SyntaxDiagnostic(item.site,message);}
}};
export declare namespace syn {
  type Error=SyntaxDiagnostic;
  type Path=string;
  type ItemMacro=FileMacro;
}
export type u32=number;
export type usize=number;
class Checked {
  constructor(private number:number){}
  expect(message:string){
    const n=this.number;
    if(!Number.isSafeInteger(n)||n<0||n>0xffffffff)throw RangeError(message);
    return n;
  }
}
export const u32={try_from(n:number){return new Checked(n);}};
export class IndexMap<K,V>{
  private readonly values=new Map<K,V>();
  static with_capacity<K,V>(capacity:usize){
    if(!Number.isSafeInteger(capacity)||capacity<0)throw RangeError("invalid ordered map capacity");
    return new IndexMap<K,V>();
  }
  len(){return this.values.size;}
  insert(key:K,value:V){
    const previous=this.get(key);
    this.values.set(key,value);
    return previous;
  }
  get(key:K){return this.values.get(key)??null;}
  index(key:K){
    const result=this.values.get(key);
    if(result===undefined)throw Error("no entry found for key");
    return result;
  }
}
class Sequence<T>{
  constructor(private values:T[]){}
  clone(){return new Sequence(this.values.slice());}
  count(){return this.values.length;}
  chain(other:Sequence<T>){return new Sequence(this.values.concat(other.values));}
  map<U>(f:(value:T)=>U){return new Sequence(this.values.map(f));}
  iter(){return this.values;}
}
export function inclusive(first:number,last:number):Sequence<number>;
export function inclusive(first:string,last:string):Sequence<string>;
export function inclusive(first:string|number,last:string|number){
  if(typeof first==="number"&&typeof last==="number"){
    const values:number[]=[];
    for(let n=first;n<=last;n++)values.push(n);
    return new Sequence(values);
  }
  if(typeof first!=="string"||typeof last!=="string")throw TypeError("expected character range");
  const values:string[]=[];
  const end=String(last).codePointAt(0)!;
  for(let n=String(first).codePointAt(0)!;n<=end;n++){
    if(n<0xd800||n>0xdfff)values.push(String.fromCodePoint(n));
  }
  return new Sequence(values);
}
export function zip<L,R>(left:readonly L[],right:readonly R[]){
  const result:[L,R][]=[];
  for(let i=0;i<left.length&&i<right.length;i++)result.push([left[i],right[i]]);
  return result;
}

class Tagged<K extends string,T=undefined,U=undefined>{
  constructor(readonly tag:K,readonly a:T,readonly b:U){}
}
export type Variant<K extends string,T=undefined,U=undefined>=Tagged<K,T,U>;
export function Variant<K extends string>(tag:K):Variant<K>;
export function Variant<K extends string,T>(tag:K,a:T):Variant<K,T>;
export function Variant<K extends string,T,U>(tag:K,a:T,b:U):Variant<K,T,U>;
export function Variant<K extends string,T,U>(tag:K,a?:T,b?:U){return new Tagged(tag,a,b);}

export function valueOf(lit:LitStr){
  if(!(lit instanceof LitStr))throw TypeError("expected string literal");
  return lit.value();
}
export function match<V>(v:V):V{
  if(!(v instanceof Tagged))throw TypeError("expected a tagged value");
  return v;
}
