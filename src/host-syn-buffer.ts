// Cursor over source-backed proc_macro tokens. Keep balanced delimiters and
// original byte spellings separate from trivia. ParseStream advances a token at
// a time, while a delimited group gives its caller an independent cursor.
import {quoted} from "./host-numbers";

export class ParseFailure {
  #error="";
  position=0;
  take(){const error=this.#error;this.#error="";return error;}
  fail(message:string):never{
    this.#error=message;
    throw message;
  }
}
export function identifier(word:string){
  return /^(?:r#)?[_\p{XID_Start}]\p{XID_Continue}*$/u.test(word);
}
function keyword(word:string){
  return /^(?:_|abstract|as|async|await|become|box|break|const|continue|crate|do|dyn|else|enum|extern|false|final|fn|for|if|impl|in|let|loop|macro|match|mod|move|mut|override|priv|pub|ref|return|Self|self|static|struct|super|trait|true|try|type|typeof|unsafe|unsized|use|virtual|where|while|yield)$/.test(word);
}
export function literalKind(word:string){
  if(word==="true"||word==="false")return "Bool";
  if(/^(?:r#*)?"/.test(word))return "Str";
  if(/^b(?:r#*)?"/.test(word))return "ByteStr";
  if(/^c(?:r#*)?"/.test(word))return "CStr";
  if(word.startsWith("b'"))return "Byte";
  if(word.startsWith("'")&&word.length>1)return "Char";
  if(/^\d/.test(word))return /^\d[\d_]*(?:\.|[eE][+-]?_*\d|f(?:32|64)$)/.test(word)?"Float":"Int";
  return "";
}

// Literal suffixes are part of the token. In particular, do not split a
// raw string at a comment marker or a delimiter inside its payload.
function first(text:string,errors:ParseFailure){
  const match=text.match(/^(?:(?:[bc]?r(#{0,255})"[\s\S]*?"\1|[bc]?"(?:\\[\s\S]|[^"\\])*"|b?'(?:\\(?:u\{[\dA-Fa-f_]+\}|x[\dA-Fa-f]{2}|.)|[^'\\\n])'|0x[\dA-Fa-f_]+|0o[0-7_]+|0b[01_]+|\d[\d_]*(?:\.(?![.\p{XID_Start}_])[\d_]*)?(?:[eE][+-]?_*\d[\d_]*)?)(?:[\p{XID_Start}_]\p{XID_Continue}*)?|(?:r#)?[\p{XID_Start}_]\p{XID_Continue}*|::|->|=>|\.\.=|\.\.|&&|\|\||==|!=|<<|>>|<=|>=|\S)/u);
  if(!match||match[0]==='"'||/^r#(?:_|crate|self|Self|super)$/.test(match[0]))return errors.fail("expected token");
  return String(match[0]);
}
function blockComment(text:string,i:number,errors:ParseFailure){
  let depth=1;
  while(depth){
    if(i>=text.length)errors.fail("unterminated block comment");
    if(text.startsWith("/*",i)){depth++;i+=2;}
    else if(text.startsWith("*/",i)){depth--;i+=2;}
    else i++;
  }
  return i;
}
export class Buffer {
  readonly words:string[]=[];
  readonly pairs=new Map<number,number>();
  readonly starts:number[]=[];
  readonly ends:number[]=[];
  private readonly joint:boolean[]=[];
  constructor(text:string,readonly errors:ParseFailure){
    const stack:number[]=[],closers:string[]=[],words=this.words,pairs=this.pairs;
    let previous=-1;
    for(let i=0;i<text.length;){
      if(/[\t-\r \u0085\u200e\u200f\u2028\u2029]/u.test(text[i])){i++;continue;}
      const line=text.startsWith("//",i);
      if(line||text.startsWith("/*",i)){
        let end=line?text.indexOf("\n",Number(i)):blockComment(text,Number(i)+2,errors);
        if(end<0)end=text.length;
        const inner=text[i+2]==="!";
        if(inner||(line?text[i+2]==="/"&&text[i+3]!=="/":text[i+2]==="*"&&text[i+3]!=="*"&&text[i+3]!=="/")){
          const doc=quoted(text.slice(i+3,line?end:end-2));
          const begin=words.length;
          const open=words.length+(inner?2:1);
          words.push("#");this.joint.push(false);
          if(inner){words.push("!");this.joint.push(true);}
          words.push("[","doc","=",doc,"]");
          this.joint.push(true,true,false,false,true);
          pairs.set(open,open+4);
          for(let j=begin;j<words.length;j++){this.starts.push(i);this.ends.push(end);}
        }
        i=end;
        continue;
      }
      const word=first(text.slice(i),errors);
      if(word==="("||word==="["||word==="{"){
        stack.push(words.length);
        closers.push(word==="("?")":word==="["?"]":"}");
      }
      if(word===")"||word==="]"||word==="}"){
        const at=stack.pop();
        if(at===undefined||closers.pop()!==word)errors.fail("unexpected closing delimiter");
        pairs.set(at,words.length);
      }
      this.joint.push(previous===i);
      this.starts.push(i);
      words.push(word);
      i+=word.length;
      this.ends.push(i);
      previous=i;
    }
    if(stack.length)errors.fail("unclosed delimiter");
  }
  tokens(start:number,end:number){
    const out:string[]=[];
    for(let i=start;i<end;i++){
      if(i>start&&!this.joint[i])out.push(" ");
      out.push(String(this.words[i]));
    }
    return out.join("");
  }
}
export class Cursor {
  constructor(readonly buffer:Buffer,public pos=0,readonly end=buffer.words.length,private readonly interrupted=false){}
  is_empty(){return this.pos===this.end;}
  peek(ahead=0){return this.pos+ahead<this.end?this.buffer.words[this.pos+ahead]:"";}
  error(message:string,prefix=true):never{
    this.buffer.errors.position=this.pos;
    return this.buffer.errors.fail((prefix&&this.is_empty()&&!this.interrupted?"unexpected end of input, ":"")+message);
  }
  consume(word:string){
    if(this.peek()!==word)return false;
    this.pos++;
    return true;
  }
  token(word:string){
    if(!this.consume(word))this.error("expected `"+word+"`");
    return word;
  }
  ident(any=false){
    const word=this.peek();
    if(!identifier(word))this.error("expected identifier");
    if(!any&&keyword(word))this.error("expected identifier, found keyword `"+word+"`");
    this.pos++;
    return word;
  }
  group(open:string){
    if(this.peek()!==open)this.error(open==="{"?"expected curly braces":open==="("?"expected parentheses":"expected square brackets");
    const start=this.pos;
    this.pos=this.buffer.pairs.get(start)!+1;
    return new Cursor(this.buffer,start+1,this.pos-1);
  }
  finish(){
    if(!this.is_empty())this.error("unexpected token");
  }
  path(){
    let path=this.consume("::")?"::":"";
    path+=this.ident(true);
    while(this.consume("::"))path+="::"+this.ident(true);
    return path;
  }
  visibility(){
    if(!this.consume("pub"))return "";
    if(this.peek()!=="(")return "pub";
    const start=this.pos,inside=this.group("(");
    if(inside.consume("in")){
      const name=inside.path();
      inside.finish();
      return "pub(in "+name+")";
    }
    const name=inside.peek();
    if(["crate","self","super"].includes(name)&&inside.pos+1===inside.end)return "pub("+name+")";
    this.pos=start;
    return "pub";
  }
}
