// The proc-macro bridge supplies already tokenized Rust input. For the
// source-backed stream, consume exactly one string token and its own suffix.
import {decodeRustString} from "./unescape";
import {Span,TokenStream,syn} from "./host-token-stream";

export class LitStr {
  constructor(private readonly text:string,private readonly at:Span){}
  span(){return this.at;}
  value(){return this.text;}
}

// Doc comments are attributes, not trivia. Nested ordinary comments can
// contain quotes, doc prefixes or further nested comments.
function trivia(src:string,pos:number){
  while(pos<src.length){
    if(/[\t-\r \u0085\u200e\u200f\u2028\u2029]/.test(src[pos])){pos++;continue;}
    if(src.startsWith("//",pos)){
      if(src.startsWith("//!",pos)||src.startsWith("///",pos)&&src[pos+3]!=="/")break;
      pos=src.indexOf("\n",pos+2);
      if(pos<0)return src.length;
    }else if(src.startsWith("/*",pos)){
      if(src[pos+2]==="!"||src[pos+2]==="*"&&src[pos+3]!=="*"&&src[pos+3]!=="/")break;
      pos+=2;
      let depth=1;
      while(depth){
        if(pos>=src.length)throw SyntaxError("unterminated block comment");
        if(src.startsWith("/*",pos)){pos+=2;depth++;}
        else if(src.startsWith("*/",pos)){pos+=2;depth--;}
        else pos++;
      }
    }else break;
  }
  return pos;
}

export function parse_macro_input(input:TokenStream,kind:typeof LitStr):LitStr|TokenStream{
  if(kind!==LitStr)throw TypeError("expected LitStr");
  const source=String(input.source).replaceAll("\r\n","\n");
  const text=source.slice(trivia(source,0));
  const at=input.span;
  if(!text)return syn.Error.new(at,"unexpected end of input, expected string literal").into_compile_error();
  const found=text.match(/^(?:r(#{0,255})"([\s\S]*?)"\1|"((?:\\[\s\S]|[^"\\])*)")(?:[\p{XID_Start}_][\p{XID_Continue}_]*)?/u);
  if(!found)return syn.Error.new(at,"expected string literal").into_compile_error();
  if(trivia(text,found[0].length)!==text.length)return syn.Error.new(at,"unexpected token").into_compile_error();
  if(found[0].includes("\r"))throw SyntaxError("bare carriage return in string");
  return new LitStr(found[2]??decodeRustString(found[3]),at);
}
