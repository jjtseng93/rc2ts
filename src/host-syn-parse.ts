// proc_macro entry points share the source-backed TokenStream ABI. Inside a
// syn handler, quote and proc_macro2 fragments use the derive adapter's strings.
import {Span,TokenStream,syn} from "./host-token-stream";
import {AttrPath} from "./host-syn";
import {quoted} from "./host-numbers";
import {Buffer,Cursor,literalKind,ParseFailure} from "./host-syn-buffer";
import {expression} from "./host-syn-expression";
export {Span,TokenStream};
export {quote,mapTokens,type proc_macro2} from "./host-syn";
export {panic} from "./std-panic";
export const Visibility="Visibility",Ident="Ident",Expr="Expr";
export type Visibility=string;
export type Ident=string;
export type Expr=string;

export class Lit {
  constructor(readonly source:string,readonly span:Span,readonly kind=literalKind(source)){
    if(!kind)throw TypeError("expected literal");
  }
  static Str(text:string,span:Span){return new Lit(quoted(text),span);}
  static Int(text:string,span:Span){
    const lit=new Lit(text,span);
    if(lit.kind!=="Int")throw Error("not an integer literal: `"+text+"`");
    return lit;
  }
  clone(){return new Lit(this.source,this.span,this.kind);}
  toString(){return this.source;}
  debug(){
    if(this.kind==="Bool")return "Lit::Bool { value: "+this.source+" }";
    return "Lit::"+this.kind+" { token: "+this.source+" }";
  }
}
export class Option<T>{
  private value:T|null=null;
  replace(value:T){
    const previous=this.value;
    this.value=value;
    return previous;
  }
  unwrap_or_else(f:()=>T){return this.value===null?f():this.value;}
}
class MetaNameValue {
  constructor(readonly value:Lit|string){}
}
export class Attribute {
  constructor(private name:string,readonly meta:MetaNameValue|null,readonly source:string){}
  path(){return new AttrPath(this.name);}
  name_value_literal(){
    return this.meta?.value instanceof Lit?this.meta.value:null;
  }
  static parse_outer(input:ParseStream){
    const row=input.cursor,attrs:Attribute[]=[];
    while(row.peek()==="#"){
      const start=row.pos++;
      if(row.peek()==="!")row.error("expected square brackets");
      const inside=row.group("[");
      const name=inside.path();
      let meta:MetaNameValue|null=null;
      if(inside.consume("=")){
        const at=inside.pos,word=inside.peek(),text=expression(inside);
        meta=new MetaNameValue(inside.pos===at+1&&literalKind(word)
          ?new Lit(word,input.span):text);
      }else if(["(","{","["].includes(inside.peek())){
        inside.group(inside.peek());
      }
      inside.finish();
      attrs.push(new Attribute(name,meta,row.buffer.tokens(start,row.pos)));
    }
    return attrs;
  }
}
export function attributeTokens(attrs:Attribute[]){
  const words:string[]=[];
  for(const a of attrs)words.push(a.source);
  return words;
}
export class ParseStream {
  private readonly nested:ParseStream[]=[];
  constructor(readonly cursor:Cursor,readonly span:Span){}
  static from(input:TokenStream,errors=new ParseFailure()){
    return new ParseStream(new Cursor(new Buffer(String(input.source).replaceAll("\r\n","\n"),errors)),input.span);
  }
  is_empty(){return this.cursor.is_empty();}
  parse(kind:typeof Visibility|typeof Ident|typeof Expr){
    if(kind===Visibility)return this.cursor.visibility();
    if(kind===Ident)return this.cursor.ident();
    return expression(this.cursor);
  }
  token(spelling:string){return this.cursor.token(spelling);}
  braced(){
    const content=new ParseStream(this.cursor.group("{"),this.span);
    this.nested.push(content);
    return content;
  }
  finish(){
    for(const stream of this.nested)stream.finish();
    this.cursor.finish();
  }
}
export type Result<T>={ok:true;value:T}|{ok:false;error:string};
export function Ok<T>(value:T):Result<T>{return {ok:true,value};}
export function parse<T>(input:ParseStream,body:()=>Result<T>):Result<T>{
  const errors=input.cursor.buffer.errors;
  try{return body();}
  catch(error){
    const message=errors.take();
    if(message)return {ok:false,error:message};
    throw error;
  }
}
export function parse_macro_input<T>(input:TokenStream,parser:(stream:ParseStream)=>Result<T>):T|TokenStream{
  const errors=new ParseFailure();
  try{
    const stream=ParseStream.from(input,errors);
    const item=parser(stream);
    if(!item.ok)return syn.Error.new(input.span,item.error).into_compile_error();
    stream.finish();
    return item.value;
  }catch(error){
    const message=errors.take();
    if(message)return syn.Error.new(input.span,message).into_compile_error();
    throw error;
  }
}
