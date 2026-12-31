// Read the generated module grammar, including nested modules, attributes,
// item visibility, references with lifetimes and typed function tails.
// Reject unsupported syntax even when the caller only observes unwrap().
import {Buffer,Cursor,ParseFailure} from "./host-syn-buffer";
import {expression} from "./host-syn-expression";
import {Macro} from "./host-syn-input";
import {Span,TokenStream,byteOffsets} from "./host-syn-stream";

export type ItemMacro={mac:Macro};
type Item={kind:string;text:string;invocation:ItemMacro|null;children:Item[]};
class Found{
  constructor(private value:ItemMacro|null){}
  expect(message:string){
    if(!this.value)throw Error(message);
    return this.value;
  }
}
class Items{
  constructor(readonly nodes:Item[]){}
  iter(){return this;}
  find_map(f:(entry:ItemMacro|null)=>ItemMacro|null){
    for(const node of this.nodes){
      const value=f(node.invocation);
      if(value)return new Found(value);
    }
    return new Found(null);
  }
}
export class File {
  readonly items:Items;
  constructor(nodes:Item[]){this.items=new Items(nodes);}
}
function type(input:Cursor){
  if(input.consume("&")){
    if(input.consume("'"))input.ident(true);
    input.consume("mut");
    type(input);
  }else if(input.peek()==="["){
    const child=input.group("[");
    type(child);
    child.finish();
  }else input.path();
}
function functionItem(input:Cursor){
  input.ident();
  const params=input.group("(");
  while(!params.is_empty()){
    params.ident();
    params.token(":");
    type(params);
    if(!params.consume(","))break;
  }
  params.finish();
  if(input.consume("->"))type(input);
  const body=input.group("{");
  while(!body.is_empty()){
    if(body.consume(";"))continue;
    expression(body);
    if(!body.consume(";"))break;
  }
  body.finish();
}
function attrs(input:Cursor){
  while(input.consume("#")){
    const meta=input.group("[");
    meta.path();
    if(meta.consume("="))expression(meta);
    else if(meta.peek()==="(")meta.group("(");
    meta.finish();
  }
}
function parseItems(input:Cursor,implementation:boolean):Item[]{
  const items:Item[]=[];
  while(!input.is_empty()){
    const start=input.pos;
    attrs(input);
    const vis=input.visibility(),kind=input.peek();
    let children:Item[]=[],invocation:ItemMacro|null=null;
    if(input.consume("const")){
      input.ident();
      input.token(":");
      type(input);
      input.token("=");
      expression(input);
      input.token(";");
    }else if(input.consume("fn"))functionItem(input);
    else if(implementation)input.error("expected an associated item");
    else if(input.consume("mod")){
      input.ident();
      if(!input.consume(";"))children=parseItems(input.group("{"),false);
    }else if(input.consume("use")){
      input.path();
      if(input.consume("as"))input.ident();
      input.token(";");
    }else if(!vis&&input.consume("impl")){
      type(input);
      children=parseItems(input.group("{"),true);
    }else{
      if(vis)input.error("expected a module item");
      const path=input.path();
      input.token("!");
      const delimiter=input.peek();
      if(delimiter!=="("&&delimiter!=="["&&delimiter!=="{")input.error("expected delimiter");
      const group=input.group(delimiter);
      const body=new TokenStream(input.buffer.tokens(group.pos,group.end));
      invocation={mac:new Macro(path,body,input.buffer.tokens(start,input.pos),Span.call_site())};
      if(delimiter!=="{")input.token(";");
    }
    items.push({kind,text:input.buffer.tokens(start,input.pos),children,invocation});
  }
  return items;
}
export function parseModule(input:Cursor){return new File(parseItems(input,false));}

// Only used for a verified, immutable include_str! whose Item::Macro arm
// is the sole observation. Offsets refer to the exact source code units
// read when validating the entire file with the Rust item parser.
export function macroItems(text:string,bounds:readonly (readonly number[])[],errors:ParseFailure){
  const bytes=byteOffsets(text),items:Item[]=[];
  let previous=-1;
  for(const [start,bang,open,close] of bounds){
    if(!(start>previous&&bang>start&&open>bang&&close>open&&close<text.length&&text[bang]==="!"))
      errors.fail("invalid static macro bounds");
    const source=text.slice(start,close+1);
    const input=new Cursor(new Buffer(source,errors)),path=input.path();
    input.token("!");
    if(input.buffer.starts.at(input.pos)!==open-start)input.ident();
    const delimiter=input.peek();
    if(!["(","[","{"].includes(delimiter)||input.buffer.starts.at(input.pos)!==open-start)
      input.error("expected macro body");
    input.group(delimiter);
    input.finish();
    const stream=new TokenStream(text.slice(open+1,close),new Span(bytes[open+1],bytes[close]));
    const mac=new Macro(path,stream,source,new Span(bytes[start],bytes[close+1]));
    items.push({kind:"Macro",text:source,children:[],invocation:{mac}});
    previous=close;
  }
  return new File(items);
}
