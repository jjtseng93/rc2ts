// Recover quote!'s original token spacing, including joint punctuation (..=,
// <=, >>) and documentation attributes. The function's complete balanced
// token row must identify one source location. Never infer offsets by name.
import type {FnItem} from "./body-declarations";
import type {Row} from "./item-syntax";
import {identifierName,identifierToken,rustTokens} from "./rust";
import {repeat,type Join,type Lookup} from "./syn-template";
import {need} from "./traversal-model";

type Comment={text:string;at:number;end:number};
function literal(text:string,cooked=false){
  if(cooked)return text.replaceAll("\\","\\\\").replaceAll("`","\\`").replaceAll("${","\\${").replaceAll("\r","\\r");
  // String.raw preserves backslashes. Escape JS's two template delimiters by
  // inserting their string values, never the contents as executable JS.
  if(text==="$"||/[\\\r\n]/.test(text))return "${"+JSON.stringify(text).replaceAll("`","\\u0060")+"}";
  return text.replace(/\$\{|`/g,w=>w==="`"?'${"\\u0060"}':'${"$"}{');
}
// quote! constructs one token tree per Rust operator. A source run like
// `>::` has two operators: only the colons remain Joint. Keep the original
// compound operators intact even where the type parser split `>>`.
const punctuation=/^[=<>!~+*/%^&|@.,;:?-]+$/;
function operators(run:string){
  return run.match(/>>=|<<=|\.\.[.=]|::|->|<-|=>|&&|\|\||<<|>>|\.\.|[=!<>+\-*/%&|^]=|./g)!.join(" ");
}
export class SynSource {
  readonly words:Row=[];
  readonly positions:number[]=[];
  readonly comments=new Map<number,Comment[]>();
  readonly quotedNotes:Row=[];
  constructor(readonly source:string){
    const offsets:number[]=[];
    for(const [i,word] of rustTokens(source,"all",offsets).entries()){
      if(word.startsWith("//")){
        const at=offsets[i],text=source.startsWith("/*",at)?word.split("\n").map(s=>s.slice(3)).join("\n"):word;
        const list=this.comments.get(this.words.length)??[];
        list.push({text,at,end:at+text.length});
        this.comments.set(this.words.length,list);
      }else{
        this.words.push(word);
        this.positions.push(offsets[i]);
      }
    }
  }
  locate(fn:FnItem){
    const row=fn.row.slice(fn.start),indices:number[]=[];
    for(let i=0;i<=this.words.length-row.length;i++)
      if(this.words[i]===row[0]&&row.every((t,k)=>this.words[i+k]===t))indices.push(i);
    need(indices.length===1,"ambiguous syntax handler");
    const offset=indices[0]+row.length-1-(fn.body?.at(-1)?.end??0);
    need(this.words[offset-1]==="{","missing body offset");
    return offset;
  }
  template(after:number,input:Row,lookup:Lookup,stream=false,suffix?:(name:string)=>string,join?:Join){
    const start=after-input.length-1;
    need(input.every((t,i)=>this.words[start+i]===t),"inconsistent quotation source");
    let offset=this.positions[start-1]+1;
    const fragments:Row=[];
    for(let i=0;i<=input.length;i++){
      for(const note of this.comments.get(start+i)??[]){
        fragments.push(this.source.slice(offset,note.at));
        const {text}=note;
        if(/^\/\/(?:\/(?!\/)|!)/.test(text)||/^\/\*(?:\*(?![*/])|!)/.test(text)){
          fragments.push(literal(text,stream));
          this.quotedNotes.push(text);
        }
        offset=note.end;
      }
      const pos=this.positions[start+i],token=input[i];
      fragments.push(this.source.slice(offset,pos));
      if(i===input.length)break;
      if(punctuation.test(token)){
        let run=token;
        while(i+1<input.length&&punctuation.test(input[i+1])&&pos+run.length===this.positions[start+i+1]){
          run+=input[++i];
        }
        fragments.push(operators(run));
      }else if(token!=="#"||input[i+1]==="["||input[i+1]==="!"&&input[i+2]==="["){
        fragments.push(literal(token,stream));
      }else if(input[i+1]==="("){
        need(input[i+2]==="#"&&identifierToken(input[i+3])&&input[i+4]===")","unsupported repeated token grammar");
        const sub=repeat(input,i+1,lookup,join);
        fragments.push("${"+sub.expr+"}");
        i=sub.end;
      }else{
        need(identifierToken(input[i+1]),"missing quotation binding");
        const name=identifierName(input[++i]);
        fragments.push("${"+lookup(name)+"}"+(suffix?.(name)??""));
      }
      offset=this.positions[start+i]+input[i].length;
    }
    const text=fragments.join("");
    const open=stream?"new TokenStream(`":"quote`",end=stream?"`)":"`";
    if(!text.includes("\n"))return open+text.trim()+end;
    const lines=text.split("\n");
    const depth=Math.min(...lines.slice(1).filter(s=>s.trim()).map(s=>s.search(/\S/)));
    return open+lines.map((line,i)=>i&&line.trim()?"    "+line.slice(depth):line.trimEnd()).join("\n")+end;
  }
}
