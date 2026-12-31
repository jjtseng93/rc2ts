import {Cursor,identifier,literalKind} from "./host-syn-buffer";
import {SourceBuffer} from "./host-syn-input";
import {Attribute,Ident,OtherPat,PatIdent,PatType,Receiver,Signature} from "./host-syn-signature";

// A token of type '>' may be adjacent to another '>' in the input. Rust
// reprints them separately in nested type arguments. Keep macro token trees
// opaque, and keep joint punctuation within lifetime and operator tokens.
export function spelling(c:Cursor,start:number,end:number,types=true){
  const words=c.buffer.words,parts:string[]=[];
  let depth=0;
  for(let i=start;i<end;i++){
    const word=words[i];
    const prev=words[i-1];
    if(word==="<")depth++;
    if(word===">"&&depth)depth--;
    if(word==="'"&&i+1<end)parts.push("'"+String(words[++i]));
    else if(word===">>"&&(types||depth>=2)){parts.push(">",">");depth=Math.max(0,depth-2);}
    else if(types&&(word==="<<"||word==="&&"))parts.push(word[0],word[1]);
    else if(word==="||"&&["(","{","[",",","=","move","return","=>"].includes(prev))parts.push("|","|");
    else if(prev==="."&&/^\d+\.\d*$/.test(word))parts.push(word.replace("."," . "));
    else if(word==="!"&&prev==="macro_rules"&&c.buffer.pairs.has(i+2)){
      const stop=c.buffer.pairs.get(i+2)!;
      parts.push("!",words[i+1],c.buffer.tokens(i+2,stop+1));
      i=stop;
    }
    else if(word==="!"&&c.buffer.pairs.has(i+1)){
      const stop=c.buffer.pairs.get(i+1)!;
      parts.push("!",c.buffer.tokens(i+1,stop+1));
      i=stop;
    }else parts.push(String(word));
  }
  return parts.join(" ");
}
export function attributes(c:Cursor,source:SourceBuffer){
  const out:Attribute[]=[];
  while(c.peek()==="#"){
    const at=c.pos++;
    const attr=c.group("["),path=attr.path();
    out.push(new Attribute(c.buffer.tokens(at,c.pos),source.span(at,c.pos),path.split("::").filter(Boolean)));
  }
  return out;
}
function step(c:Cursor){
  c.pos=(c.buffer.pairs.get(c.pos)??c.pos)+1;
}
export function angles(c:Cursor){
  if(!c.consume("<"))return;
  let depth=1;
  while(depth>0){
    if(c.is_empty())c.error("expected `>`");
    const token=c.peek();
    if(token==="<")depth++;
    else if(token==="<<")depth+=2;
    else if(token===">")depth--;
    else if(token===">>")depth-=2;
    if(depth<0)c.error("unexpected token");
    step(c);
  }
}
export function scan(c:Cursor,stops:string[]){
  while(!c.is_empty()&&!stops.includes(c.peek())){
    if(c.peek()==="<")angles(c);
    else step(c);
  }
}
export const expectedType="expected one of: `for`, parentheses, `unsafe`, `fn`, `extern`, identifier, `::`, `<`, `dyn`, square brackets, `*`, `&`, `!`, `impl`, `_`, lifetime";
const expectedPattern="expected one of: identifier, `::`, `<`, `_`, literal, `const`, `ref`, `mut`, `&`, parentheses, square brackets, `..`, `const`";
function pattern(c:Cursor,source:SourceBuffer){
  const start=c.pos,key=c.peek();
  if(!identifier(key)&&!literalKind(key)&&!["::","<","<<","&","&&","(","[","..","..=","-"].includes(key))
    c.error(expectedPattern);
  const ref=c.consume("ref")?"ref":null;
  const mut=c.consume("mut")?"mut":null;
  const at=c.pos,word=c.peek();
  if(identifier(word)&&!["_","self","Self","crate","super","const","true","false"].includes(word)&&
    (at+1===c.end||c.peek(1)==="@")){
    const ident=new Ident(c.ident(),source.span(at));
    if(c.peek()==="@"&&c.peek(1)==="")c.error(expectedPattern);
    return new PatIdent({attrs:[],by_ref:ref,mutability:mut,ident,subpat:c.is_empty()?null:spelling(c,c.pos,c.end)},source.span(start,c.end));
  }
  if(ref||mut)c.error("expected identifier");
  return new OtherPat(spelling(c,start,c.end),source.span(start,c.end));
}
function receiver(c:Cursor,attrs:Attribute[]){
  const start=c.pos;
  const reference=c.consume("&");
  if(reference&&c.consume("'"))c.ident(true);
  const head=spelling(c,start,c.pos);
  const mut=c.consume("mut")?"mut":null;
  if(!c.consume("self")||!c.is_empty()&&c.peek()!==":"){
    c.pos=start;return;
  }
  if(reference){
    c.finish();
    return new Receiver(attrs,head+(mut?" mut":""),null,"","Reference");
  }
  if(c.is_empty())return new Receiver(attrs,"",mut,"","Value");
  const typed=spelling(c,c.pos,c.end);
  c.token(":");
  if(c.is_empty())c.error(expectedType);
  return new Receiver(attrs,"",mut,typed,"Typed");
}
export function signature(header:string,c:Cursor,source:SourceBuffer,output:string){
  const inputs:(Receiver|PatType)[]=[];
  let tail="";
  while(!c.is_empty()){
    const attrs=attributes(c,source),start=c.pos;
    if(c.peek()===","||c.is_empty())c.error(expectedPattern);
    scan(c,[","]);
    const arg=new Cursor(c.buffer,start,c.pos),self=receiver(arg,attrs);
    if(self){
      if(inputs.length)arg.error("unexpected method receiver",false);
      inputs.push(self);
    }else if(arg.peek()===".."&&arg.peek(1)==="."){
      tail=(inputs.length?" , ":"")+spelling(c,start,c.pos);
      if(c.consume(","))tail+=" ,";
      c.finish();
      break;
    }else{
      scan(arg,[":"]);
      const pat=pattern(new Cursor(c.buffer,start,arg.pos),source);
      arg.token(":");
      if(arg.is_empty())arg.error(expectedType);
      inputs.push(new PatType(attrs,pat,spelling(c,arg.pos,arg.end)));
    }
    if(c.consume(",")&&c.is_empty())tail=" ,";
  }
  return new Signature(header,inputs,tail,output);
}
