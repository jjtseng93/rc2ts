import {Delimiter as D, type Span,type MismatchedClosingDelimiter} from "../output/rustc_parse/src/lexer/diagnostics.api"
import {Matching,TokenTreeDiagInfo,report_suspicious_mismatch_block,report_missing_open_delim,make_errors_for_mismatched_closing_delims} from "../output/rustc_parse/src/lexer/diagnostics"
class SourcePoint {
    constructor(readonly start:number,readonly end:number){}
    lo(){return this.start}
    with_hi(n:number){return new SourcePoint(this.start,n)}
    shrink_to_lo(){return new SourcePoint(this.start,this.start)}
    shrink_to_hi(){return new SourcePoint(this.end,this.end)}
    contains(other:SourcePoint){return this.start<=other.start&&this.end>=other.end}
    to(other:SourcePoint){return new SourcePoint(this.start,other.end)}
    eq(other:SourcePoint){return this.start===other.start&&this.end===other.end}
}
class ErrorData {
    labels:string[]=[]
    span_label(span:Span,text:string){this.labels.push(span.lo()+":"+text);return this}
}
class Parse {
    dcx(){return this}
    create_err(data:ReturnType<typeof MismatchedClosingDelimiter>){
        const err=new ErrorData();
        console.log(data.message)
        for(const [span,text] of data.labels)err.span_label(span,text);
        return err;
    }
    span_to_margin(span:Span){return span.lo()%2}
}
function run(){
    const sess=new Parse(),err=new ErrorData(),info=new TokenTreeDiagInfo();
    const a=new SourcePoint(1,2),b=new SourcePoint(4,5),c=new SourcePoint(8,9);
    info.empty_block_spans.push(b);
    info.matching_block_spans.push(new Matching(a,c),new Matching(b,c));
    info.if_let_chain_hint_spans.push(a)
    for(const found_delim of [D.Brace,D.Bracket,D.Parenthesis,null] as const){
        info.unmatched_delims.push({found_delim,found_span:c,unclosed_span:a,candidate_span:b})
    }
    console.log(make_errors_for_mismatched_closing_delims(info.unmatched_delims,sess).length)
    console.log(report_missing_open_delim(err,info.unmatched_delims),info.unmatched_delims.length)
    report_suspicious_mismatch_block(err,info,sess,D.Brace)
    console.log(err.labels.length)

}
run()
