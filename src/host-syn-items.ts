// Source-backed syn item parser. Groups stay balanced and each parse routine
// owns exactly its input cursor. Reject malformed inputs through syn::Error
// while preserving unrelated exceptions thrown by procedural macro code.
import {Cursor,identifier,literalKind,ParseFailure} from "./host-syn-buffer";
import {angles,attributes,expectedType,scan,signature,spelling} from "./host-syn-arguments";
import {SourceBuffer} from "./host-syn-input";
import {Implementation,type ImplItem,Parts} from "./host-syn-members";
import {syn} from "./host-syn-model";
import {type Attribute,Generics,Ident,SyntaxNode,join} from "./host-syn-signature";
import {Span,TokenStream} from "./host-syn-stream";
export {TokenStream} from "./host-syn-stream";
export {Attribute,Generics,Ident,Pat,PatIdent,FnArg,ReceiverKind,Signature,join,cloned,asIdent,patternSite,
  type Visibility,type Path,type WhereClause,type Type} from "./host-syn-signature";
export {ImplItem,Modifiers,Punctuated,Token,TraitItem,TraitItemFn,TraitItemConst,TraitItemMacro,TraitItemType,map} from "./host-syn-members";

function readPath(c:Cursor){
  c.consume("::");
  for(;;){
    if(["crate","super","self","Self"].includes(c.peek()))c.pos++;
    else c.ident();
    if(c.peek()==="::"&&c.peek(1)==="<")c.pos++;
    angles(c);
    if(!c.consume("::"))return;
  }
}
function block(c:Cursor){
  const start=c.pos;
  const inner=c.group("{");
  // Macro bodies are token trees. Do not treat their punctuation or
  // metavariables as operators of an expression in the containing block.
  while(!inner.is_empty()){
    const t=inner.peek();
    if(["+","-","/","=","==","=>"].includes(t)&&inner.peek(1)===";"){
      inner.pos++;inner.error("expected an expression");
    }
    inner.pos=(inner.buffer.pairs.get(inner.pos)??inner.pos)+1;
  }
  return spelling(c,start,c.pos,false);
}
function fnHeader(c:Cursor){
  const saved=c.pos;
  c.consume("const");
  c.consume("async");
  c.consume("unsafe");
  if(c.consume("extern")&&literalKind(c.peek())==="Str")c.pos++;
  if(c.consume("fn"))return true;
  c.pos=saved;
  return false;
}
export class ParseStream {
  private readonly nested:ParseStream[]=[];
  constructor(private source:SourceBuffer,private c=new Cursor(source.buffer)){}
  private finish(){
    for(const group of this.nested)group.finish();
    this.c.finish();
  }
  complete<T>(parsed:T){this.finish();return parsed;}
  is_empty(){return this.c.is_empty();}
  token(word:string){return this.c.token(word);}
  outer():Attribute[]{return attributes(this.c,this.source);}
  braced(){
    const group=new ParseStream(this.source,this.c.group("{"));
    this.nested.push(group);
    return group;
  }
  visibility(){return this.c.visibility();}
  private node(start:number){
    return new SyntaxNode(spelling(this.c,start,this.c.pos),this.source.span(start,this.c.pos));
  }
  path(){
    const start=this.c.pos;
    readPath(this.c);
    return this.node(start);
  }
  generics(){
    const c=this.c,start=c.pos;
    if(c.peek()==="<"&&(identifier(c.peek(1))||["'",">","#"].includes(c.peek(1)))&&c.peek(2)!=="as")angles(c);
    return new Generics(spelling(c,start,c.pos),this.source.span(start,c.pos));
  }
  type(){
    const c=this.c,start=c.pos;
    while(["&","&&","*"].includes(c.peek())){
      const pointer=c.peek()==="*";c.pos++;
      if(pointer&&c.consume("const"))continue;
      if(!pointer&&c.consume("'"))c.ident(true);
      c.consume("mut");
    }
    if(c.peek()==="("||c.peek()==="[")c.group(c.peek());
    else if(c.peek()==="!"||c.peek()==="_")c.pos++;
    else if(["impl","dyn","fn","unsafe","extern","for"].includes(c.peek()))scan(c,["where","{",";","=",","]);
    else{
      if(c.peek()==="<"){angles(c);c.token("::");}
      if(!identifier(c.peek())&&c.peek()!=="::")c.error(expectedType);
      readPath(c);
      if(c.consume("!")){
        if(!c.buffer.pairs.has(c.pos))c.error("expected delimiter");
        c.group(c.peek());
      }
    }
    return this.node(start);
  }
  where_clause(){
    const c=this.c,start=c.pos;
    if(!c.consume("where"))return null;
    scan(c,["{",";","="]);
    return this.node(start);
  }
  private verbatim(start:number){
    const c=this.c;
    const text=c.buffer.tokens(start,c.pos),site=this.source.span(start,c.pos);
    const parts=new Parts();
    parts.stream=new TokenStream(text,site);
    return new Implementation("Verbatim",text,site,[],parts);
  }
  item():ImplItem{
    const c=this.c,start=c.pos,attrs=this.outer(),vis=c.visibility();
    const def=c.peek()==="default"&&c.peek(1)!=="!"&&c.consume("default"),at=c.pos;
    if(fnHeader(c)){
      c.ident();
      angles(c);
      const header=spelling(c,at,c.pos),args=c.group("("),suffix=c.pos;
      if(c.consume("->")){
        const first=c.pos;
        scan(c,["where","{",";",","]);
        if(first===c.pos)c.error(expectedType);
      }
      this.where_clause();
      const sig=signature(header,args,this.source,spelling(c,suffix,c.pos));
      if(c.consume(";"))return this.verbatim(start);
      const bodyAt=c.pos;
      const body=new SyntaxNode(block(c),this.source.span(bodyAt,c.pos));
      const text=[join(attrs," "),vis,def?"default":"",sig.toString(),body.text].join(" ");
      const parts=new Parts();
      parts.sig=sig;parts.block=body;
      return new Implementation("Fn",text,this.source.span(start,c.pos),attrs,parts);
    }
    if(c.peek()==="type"||c.peek()==="const"){
      const key=c.peek();c.pos++;
      const name=c.pos,ident=new Ident(c.ident(key==="const"&&c.peek()==="_"),this.source.span(name));
      const params=this.generics();
      let ty:SyntaxNode|undefined;
      if(key==="const"){
        c.token(":");ty=this.type();
      }else if(c.consume(":"))scan(c,["where","=",";"]);
      const eq=c.consume("=");
      if(eq){
        if(c.peek()===";"||c.is_empty())c.error(ty?"expected an expression":expectedType);
        if(ty){
          while(!c.is_empty()&&c.peek()!==";"&&c.peek()!=="where")c.pos=(c.buffer.pairs.get(c.pos)??c.pos)+1;
        }else this.type();
      }
      const where=this.where_clause();
      c.token(";");
      if(!eq||ty&&(where||params.text))return this.verbatim(start);
      const text=spelling(c,at,c.pos);
      const site=this.source.span(start,c.pos),prefix=[join(attrs," "),vis,def?"default":"",text].join(" ");
      const parts=new Parts();
      parts.ident=ident;
      parts.generics=new Generics(params.text,params.site,where?.text);
      parts.ty=ty;
      return new Implementation(ty?"Const":"Type",prefix,site,attrs,parts);
    }
    if(vis||def)c.error("expected an associated item");
    readPath(c);
    if(!c.consume("!"))c.error("expected `!`",false);
    const open=c.peek();
    if(!c.buffer.pairs.has(c.pos))c.error("expected delimiter");
    c.group(open);
    const mac=this.node(at),semi=open==="{"?null:c.token(";");
    const parts=new Parts();
    parts.mac=mac;parts.semi_token=semi?";":null;
    return new Implementation("Macro",c.buffer.tokens(start,c.pos),this.source.span(start,c.pos),attrs,parts);
  }
}
export function braced(input:ParseStream){return input.braced();}
export function macro(invoke:(parse:(tokens:TokenStream)=>ParseStream)=>TokenStream){
  const errors=new ParseFailure();
  let source:SourceBuffer|undefined,site=Span.call_site();
  try{
    return invoke(tokens=>{
      source=undefined;
      site=tokens.span;
      source=SourceBuffer.from(tokens,errors);
      return new ParseStream(source);
    });
  }catch(error){
    const message=errors.take();
    if(!message||error!==message)throw error;
    return syn.Error.new(source?.span(errors.position)??site,message).to_compile_error();
  }
}
