import {Buffer,Cursor,identifier,literalKind,ParseFailure} from "./host-syn-buffer";
import {expression} from "./host-syn-expression";
import {Span,TokenStream,byteOffsets} from "./host-syn-stream";
import {decodeRustString} from "./unescape";

export type Token=string;
export class Optional<T>{
  constructor(readonly spelling:T,private present=false){}
  is_some(){return this.present;}
}
export type Option<T>=Optional<T>;
export class Ident {
  constructor(private word:string,readonly site:Span){}
  span(){return this.site;}
  to_string(){return this.word;}
  toString(){return this.word;}
}
export class LitStr {
  constructor(private source:string,readonly site:Span){}
  value(){
    if(this.source.startsWith("r"))return this.source.slice(this.source.indexOf('"')+1,this.source.lastIndexOf('"'));
    return decodeRustString(this.source.slice(1,this.source.lastIndexOf('"')));
  }
  span(){return this.site;}
  clone(){return new LitStr(this.source,this.site);}
  toString(){return this.source;}
}
export class Macro {
  constructor(readonly path:string,readonly tokens:TokenStream,private text:string,readonly site:Span){}
  parse_body(){
    const input=new Buffer(this.tokens.source,new ParseFailure());
    if(input.words.length!==1||literalKind(input.words[0])!=="Str")return null;
    return new LitStr(input.words[0],this.tokens.span);
  }
  span(){return this.site;}
  clone(){return new Macro(this.path,this.tokens.clone(),this.text,this.site);}
  toString(){return this.text;}
}
export class Expr {
  constructor(readonly kind:"Lit"|"Macro"|"Other",readonly lit:LitStr|null,
    private invocation:Macro|null,private text:string,readonly site:Span){}
  span(){return this.site;}
  get mac(){
    if(!this.invocation)throw TypeError("expected macro expression");
    return this.invocation;
  }
  toString(){return this.text;}
}
export class SourceBuffer {
  constructor(readonly stream:TokenStream,readonly buffer:Buffer,readonly text:string,readonly bytes:Uint32Array){}
  static from(stream:TokenStream,errors:ParseFailure){
    const text=stream.source;
    return new SourceBuffer(stream,new Buffer(text,errors),text,byteOffsets(text));
  }
  span(at:number,end=at+1){
    const start=this.buffer.starts[at]??this.text.length;
    const finish=this.buffer.ends[end-1]??this.text.length;
    const base=this.stream.span.start;
    return this.stream.location(start,finish)??new Span(base+Number(this.bytes[start]),base+Number(this.bytes[finish]));
  }
}
function readExpression(cursor:Cursor,source:SourceBuffer){
  const start=cursor.pos,key=cursor.peek(),text=expression(cursor),span=source.span(start,cursor.pos);
  if(cursor.pos===start+1&&literalKind(key)){
    return new Expr("Lit",literalKind(key)==="Str"?new LitStr(key,span):null,null,text,span);
  }
  // Preserve the difference between a path macro, a qualified invocation,
  // and a larger expression merely containing a macro call.
  if(identifier(key)||key==="::"){
    const probe=new Cursor(cursor.buffer,start,cursor.pos);
    const name=probe.path();
    if(probe.consume("!")&&cursor.buffer.pairs.get(probe.pos)===probe.end-1){
      const begin=cursor.buffer.ends[probe.pos],end=cursor.buffer.starts[probe.end-1];
      const base=source.stream.span.start;
      const stream=new TokenStream(String(source.text.slice(begin,end)),new Span(base+Number(source.bytes[begin]),base+Number(source.bytes[end])));
      return new Expr("Macro",null,new Macro(name,stream,text,span),text,span);
    }
  }
  return new Expr("Other",null,null,text,span);
}
export class ParseStream {
  private readonly nested:ParseStream[]=[];
  constructor(readonly source:SourceBuffer,readonly cursor=new Cursor(source.buffer)){}
  ident(){
    const at=this.cursor.pos;
    return new Ident(this.cursor.ident(),this.source.span(at));
  }
  lit_str(){
    const input=this.cursor,at=input.pos,key=input.peek();
    if(literalKind(key)!=="Str")input.error("expected string literal");
    input.pos++;
    return new LitStr(key,this.source.span(at));
  }
  expr(){return readExpression(this.cursor,this.source);}
  optional(spelling:string){return new Optional(spelling,this.cursor.consume(spelling));}
  is_empty(){return this.cursor.is_empty();}
  end<T>(value:T){
    if(!this.is_empty())this.cursor.error("expected `"+this.separator+"`");
    this.finish();
    return value;
  }
  separator="";
  token(spelling:string){
    // Generated punctuation parsers report their own expected-token error.
    // A custom keyword uses the ordinary ParseStream end-of-input message.
    if(!this.cursor.consume(spelling))this.cursor.error("expected `"+spelling+"`",identifier(spelling));
  }
  braced(){
    const group=new ParseStream(this.source,this.cursor.group("{"));
    this.nested.push(group);
    return group;
  }
  finish(){
    for(const group of this.nested)group.finish();
    this.cursor.finish();
  }
}
export function braced(input:ParseStream){return input.braced();}
export type Parser<T>=(stream:ParseStream)=>T;
export type Punctuated<T>=T[];
// In this grammar the outer separator is never consumed by an element.
// Skip balanced token trees (notably env!(...) and calls) without splitting
// their arguments. Each parser calls end() before mapping the next input.
export const Punctuated={
  parse_terminated<T>(input:ParseStream,separator:string,f:Parser<T>):Punctuated<T>{
    const groups:ParseStream[]=[];
    const cursor=input.cursor;
    while(!cursor.is_empty()){
      const start=cursor.pos;
      while(!cursor.is_empty()&&cursor.peek()!==separator)
        cursor.pos=(cursor.buffer.pairs.get(cursor.pos)??cursor.pos)+1;
      const group=new ParseStream(input.source,new Cursor(cursor.buffer,start,cursor.pos,!cursor.is_empty()));
      group.separator=separator;
      groups.push(group);
      cursor.consume(separator);
    }
    const values=groups.map(f);
    return values;
  },
};
