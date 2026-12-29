import {Lexer} from "../output/rustc_parse/src/lexer/tokentrees"
import {Lexer as Cursor} from "../output/rustc_parse/src/lexer/mod.partial"
import {Cursor as Source,FrontmatterAllowed} from "../output/rustc_lexer/src/lib"
import {ParseSess} from "../src/parse-compat"
import {At} from "../output/rustc_parse/src/lexer/tokentrees.api"
import {type Span} from "../output/rustc_parse/src/lexer/diagnostics.api"
class Problem  {
    constructor(readonly message:string){}
    labels:string[]=[];
    span_label(span:Span,text:string){this.labels.push(span.lo()+":"+text);return this}
}
class SourceInfo {
    readonly starts:number[]=[];
    readonly margins:number[]=[];
    constructor(text:string){
        let start=0;
        for(const line of String(text).split("\n")){
            this.starts.push(start)
            this.margins.push(Buffer.byteLength(line)-Buffer.byteLength(line.trimStart()))
            start+=Buffer.byteLength(line)+1
        }
    }
    is_multiline(span:At){
        for(const start of this.starts)if(start>span.raw.lo&&start<=span.raw.hi)return true;
        return false;
    }
    span_to_margin(span:Span){
        let i=0;
        while(i+1<this.starts.length&&this.starts[i+1]<=span.lo())i++;
        return Math.min(this.margins[i],span.lo()-this.starts[i])
    }
}
class Session {
    readonly psess=new ParseSess();
    constructor(readonly info:SourceInfo){}
    last:Problem|null=null;
    dcx(){return this}
    struct_span_err(span:Span,msg:string){return this.last=new Problem(msg+" at "+span.lo())}
    source_map(){return this.info}
}
class Input {
    readonly input:Cursor;
    next_token_from_cursor(){return this.input.next_token_from_cursor()}
    constructor(readonly psess:Session,source:string){
        this.input=new Cursor(psess.psess,0,0,source,Source.new(source,FrontmatterAllowed.No),null);
    }
}
function test(source:string){
    const session=new Session(new SourceInfo(source));
    const lex=new Lexer(new Input(session,source));
    {
        const res=lex.lex_token_trees(false)
        if("error" in res){console.log(session.last?.message,session.last?.labels.length);return}
        console.log(res.tts.len(),lex.diag_info.unmatched_delims.length,lex.diag_info.empty_block_spans.length,lex.diag_info.if_let_chain_hint_spans.length);
    }
}
for(const text of ['fn main(){println!("🦀");}',"() {} {[(()]}","{&&x}","[[[[[[[","(]", "[(]", "}", "{)]}","{}]"])test(text);
