import {print,read,type Captures} from "./choice-head";
import {distinct,definition,sections} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {punctuation} from "./punctuation";
import {stringToken} from "./record-code";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";

function dependencies(ctx:RecordIndex){
  const {token,pretty}=punctuation(ctx),s=ctx.scope;
  const info=definition(s,"UnmatchedDelim","struct","rustc_parse::lexer");
  signature(info,`pub(crate) struct UnmatchedDelim {
    pub found_delim: Option<Delimiter>, pub found_span: Span,
    pub unclosed_span: Option<Span>,pub candidate_span: Option<Span>,}`);
  const diag=definition(s,"Diag","struct","rustc_errors::diagnostic");
  const sess=definition(s,"ParseSess","struct","rustc_session::parse");
  const source=definition(s,"SourceMap","struct","rustc_span::source_map");
  const span=definition(s,"Span","struct","rustc_span::span_encoding").parent?.();
  for(const method of [
    "pub fn lo(self)->BytePos","pub fn with_hi(self,hi:BytePos)->Span","pub fn contains(self,other:Span)->bool",
    "pub fn shrink_to_lo(self)->Span","pub fn shrink_to_hi(self)->Span","pub fn to(self,end:Span)->Span",
  ])signature(span,method);
  const dcx=definition(sess,"DiagCtxtHandle","struct","rustc_errors");
  signature(dcx,"pub fn create_err(self,err:impl Diagnostic<'a>)->Diag<'a>");

  signature(diag,"pub fn span_label(&mut self,span:Span,label:impl Into<DiagMessage>)->&mut Self");
  signature(sess,"pub fn dcx(&self)->DiagCtxtHandle<'_>");
  signature(source,"pub fn span_to_margin(&self,sp:Span)->Option<usize>");
  const decl=definition(s,"MismatchedClosingDelimiter","struct","rustc_parse::diagnostics");
  const record=decl.source().items.get("MismatchedClosingDelimiter")!;
  const base=decl.derive?.("Diagnostic","diag");
  need(base?.id==="rustc_macros"&&decl.derive?.("Diagnostic","label")===base&&
    decl.derive?.("Diagnostic","primary_span")===base,"diagnostic derive");
  const group=base.child("diagnostics"),builder=group?.child("diagnostic_builder");
  signature(group,"fn diagnostic_derive(s:Structure<'_>)->TokenStream{DiagnosticDerive::new(s).into_tokens()}");
  signature(group?.child("diagnostic"),"let mut diag=rustc_errors::Diag::new(dcx,level,#message);");
  signature(builder,"diag.span(#binding);");
  signature(builder,"quote!{diag.arg(stringify!(#ident),#field_binding);}");
  definition(decl,"Span","struct","rustc_span::span_encoding");
  const err=read(record.row,`#[derive(Diagnostic)]#[diag(@@message)]
    pub(crate) struct MismatchedClosingDelimiter{
      #[primary_span] pub spans:Vec<Span>,pub delimiter:String,
      #[label(@@unmatched)] pub unmatched:Span,
      #[label(@@candidate)] pub opening_candidate:Option<Span>,
      #[label(@@unclosed)] pub unclosed:Option<Span>,}`);
  const literal=(key:string)=>{
    const text=stringToken(err[key][0]);
    need(text!==undefined,"diagnostic string");
    return text;
  };
  const [prefix,suffix,...extra]=literal("message").split("{$delimiter}");
  need(suffix!==undefined&&!extra.length&&!/[{}]/.test(prefix+suffix),"delimiter message argument");
  const q=JSON.stringify;
  const label=(key:string)=>{
    const text=literal(key);
    need(!/[{}]/.test(text),"literal span label");
    return q(text);
  };
  ctx.provide(s,"api",`import {Delimiter,type DelimiterValue,as_close_token_kind} from "${token}";
export * as pprust from "${pretty}";
export {as_close_token_kind,Delimiter,type DelimiterValue};
export type Vec<T>=T[];
export type Option<T>=T|null;
export type bool=boolean;
export interface Span {
    lo():number
    with_hi(n:number):Span
    shrink_to_lo():Span
    shrink_to_hi():Span
    contains(other:Span):boolean
    to(other:Span):Span
    eq(other:Span):boolean
}
export interface Diag {span_label(span:Span,message:string):this}
export interface SourceMap {span_to_margin(span:Span):number|null}
export type UnmatchedDelim={found_delim:DelimiterValue|null,found_span:Span,unclosed_span:Span|null,candidate_span:Span|null}
export type MismatchedClosingDelimiter={spans:Span[],delimiter:string,unmatched:Span,opening_candidate:Span|null,unclosed:Span|null}
export function MismatchedClosingDelimiter(input:MismatchedClosingDelimiter){
    const labels:[Span,string][]=[[input.unmatched,${label("unmatched")}]]
    if(input.opening_candidate)labels.push([input.opening_candidate,${label("candidate")}])
    if(input.unclosed)labels.push([input.unclosed,${label("unclosed")}])
    return {message:${q(prefix)}+input.delimiter+${q(suffix)},spans:input.spans,labels}
}
export interface ParseSess {dcx():{create_err(data:ReturnType<typeof MismatchedClosingDelimiter>):Diag}}
`);
  return ctx.relative(s,"api");
}

function emit(a:Captures,template:string){
  const text=print(a,template);
  return text.replace(/%([a-z]+\d+)/g,(_,key)=>{
    const literal=stringToken(a[key][0]);
    need(literal!==undefined,"literal label");
    if(key!=="format0")return JSON.stringify(literal);
    const [prefix,suffix,...rest]=literal.split("{"+a.missed_open[0]+"}");
    need(suffix!==undefined&&!rest.length&&!/[{}]/.test(prefix+suffix),"one delimiter placeholder");
    return JSON.stringify(prefix)+"+"+print(a,"@missed_open")+"+"+JSON.stringify(suffix);
  });
}

export function delimiterDiagnostic(t:Row,get:()=>RecordIndex){
  if(!["UnmatchedDelim","MismatchedClosingDelimiter","span_to_margin","token_kind_to_string"].every(key=>t.includes(key)))return;
  const m=sections(t);
  read(m.imports,`use rustc_ast::token::Delimiter;
    use rustc_errors::Diag;use rustc_session::parse::ParseSess;use rustc_span::Span;
    use rustc_span::source_map::SourceMap;use super::UnmatchedDelim;
    use crate::diagnostics::MismatchedClosingDelimiter;use crate::pprust;`);
  need(m.items.length===5,"delimiter diagnostics");
  const a0=read(m.items[0].body,`#[derive(Default)]
pub(super) struct @TokenTreeDiagInfo {
    pub open_delimiters: Vec<(Delimiter, Span)>,
    pub unmatched_delims: Vec<UnmatchedDelim>,
    pub last_unclosed_found_span: Option<Span>,
    pub empty_block_spans: Vec<Span>,
    pub if_let_chain_hint_spans: Vec<Span>,
    pub matching_block_spans: Vec<(Span, Span)>,
}`);
  const t0=emit(a0,`export class DelimBuffer {
    rows: UnmatchedDelim[] = []
    push(item:UnmatchedDelim){this.rows.push(item)}
    get length(){return this.rows.length}
}
export class Matching {
    constructor(readonly open:Span,readonly close:Span){}
}
class Matched {
    constructor(readonly span:Span,public same_ident:bool){}
}
export class @TokenTreeDiagInfo {
    open_delimiters: Vec<[DelimiterValue,Span]> = []
    unmatched_delims = new DelimBuffer()
    last_unclosed_found_span: Option<Span> = null
    empty_block_spans: Vec<Span> = []
    if_let_chain_hint_spans: Vec<Span> = []
    matching_block_spans: Vec<Matching> = []
}`);
  const a1=read(m.items[1].body,`pub(super) fn @same_indentation_level(@sm: &SourceMap, @open_sp: Span, @close_sp: Span) -> bool {
    match (@sm.span_to_margin(@open_sp), @sm.span_to_margin(@close_sp)) {
        (Some(@open_padding), Some(@close_padding)) => @open_padding == @close_padding,
        _ => false,
    }
}`);
  const t1=emit(a1,`export function @same_indentation_level(@sm:SourceMap,@open_sp:Span,@close_sp:Span):bool{
    let @open_padding=@sm.span_to_margin(@open_sp),@close_padding=@sm.span_to_margin(@close_sp)
    return @open_padding!==null&&@close_padding!==null&&@open_padding===@close_padding
}`);
  const a2=read(m.items[2].body,`pub(super) fn @report_missing_open_delim(
    @err: &mut Diag<'_>,
    @unmatched_delims: &mut Vec<UnmatchedDelim>,
) -> bool {
    let mut @reported_missing_open = false;
    @unmatched_delims.retain(|@unmatch_brace| {
        if let Some(@delim) = @unmatch_brace.found_delim
            && matches!(@delim, Delimiter::Parenthesis | Delimiter::Bracket)
        {
            let @missed_open = match @delim {
                Delimiter::Parenthesis => "(",
                Delimiter::Bracket => "[",
                _ => unreachable!(),
            };
            if let Some(@unclosed_span) = @unmatch_brace.unclosed_span {
                @err.span_label(@unclosed_span, @@label2);
            }
            @err.span_label(
                @unmatch_brace.found_span.shrink_to_lo(),
                format!(@@format0),
            );
            @reported_missing_open = true;
            false
        } else {
            true
        }
    });
    @reported_missing_open
}`);
  distinct([a2.err[0],a2.unmatched_delims[0],a2.reported_missing_open[0],a2.unmatch_brace[0],a2.delim[0],a2.missed_open[0],a2.unclosed_span[0],"i","keep"]);
  const t2=emit(a2,`export function @report_missing_open_delim(@err:Diag,@unmatched_delims:DelimBuffer):bool{
    let @reported_missing_open=false;
    let keep:UnmatchedDelim[]=[];
    let i=0;
    try{
        for(const @unmatch_brace of @unmatched_delims.rows){
            let @delim=@unmatch_brace.found_delim;
            if(@delim===Delimiter.Parenthesis||@delim===Delimiter.Bracket){
                let @missed_open=@delim===Delimiter.Parenthesis?"(":"[";
                let @unclosed_span=@unmatch_brace.unclosed_span;
                if(@unclosed_span){
                    @err.span_label(@unclosed_span,%label2);
                }
                @err.span_label(@unmatch_brace.found_span.shrink_to_lo(), %format0);
                @reported_missing_open=true
            }else{keep.push(@unmatch_brace)}
            i++;
        }
    }finally{
        for(;i<@unmatched_delims.length;i++)keep.push(@unmatched_delims.rows[i]);
        @unmatched_delims.rows=keep;
    }
    return @reported_missing_open
}`);
  const a3=read(m.items[3].body,`pub(super) fn @report_suspicious_mismatch_block(
    @err: &mut Diag<'_>,
    @diag_info: &@TokenTreeDiagInfo,
    @sm: &SourceMap,
    @delim: Delimiter,
) {
    let mut @matched_spans: Vec<(Span, bool)> = @diag_info
        .matching_block_spans
        .iter()
        .map(|&(@open, @close)| (@open.with_hi(@close.lo()), @same_indentation_level(@sm, @open, @close)))
        .collect();
    @matched_spans.sort_by_key(|(span, _)| span.lo());
    for @i in 0..@matched_spans.len() {
        let (@block_span, same_ident) = @matched_spans[@i];
        if same_ident {
            for @j in @i + 1..@matched_spans.len() {
                let (@inner_block, @inner_same_ident) = @matched_spans[@j];
                if @block_span.contains(@inner_block) && !@inner_same_ident {
                    @matched_spans[@j] = (@inner_block, true);
                }
            }
        }
    }
    let @candidate_span =
        @matched_spans.into_iter().rev().find(|&(_, same_ident)| !same_ident).map(|(span, _)| span);
    if let Some(@block_span) = @candidate_span {
        @err.span_label(@block_span.shrink_to_lo(), @@label0);
        @err.span_label(
            @block_span.shrink_to_hi(),
            @@label1,
        );
        if @delim == Delimiter::Brace {
            for span in @diag_info.empty_block_spans.iter() {
                if @block_span.contains(*span) {
                    @err.span_label(*span, @@label2);
                    break;
                }
            }
        }
    } else {
        if let Some(@parent) = @diag_info.matching_block_spans.last()
            && @diag_info.open_delimiters.last().is_none()
            && @diag_info.empty_block_spans.iter().all(|&@sp| @sp != @parent.0.to(@parent.1))
        {
            @err.span_label(@parent.0, @@label3);
            @err.span_label(@parent.1, @@label4);
        }
    }
    for span in @diag_info.if_let_chain_hint_spans.iter() {
        @err.span_label(*span, @@label5);
    }
}`,{same_indentation_level:a1.same_indentation_level,TokenTreeDiagInfo:a0.TokenTreeDiagInfo});
  const t3=emit(a3,`export function @report_suspicious_mismatch_block(@err:Diag,@diag_info:@TokenTreeDiagInfo,@sm:SourceMap,@delim:DelimiterValue){
    const @matched_spans: Matched[] = [];
    for(const pair of @diag_info.matching_block_spans){
        const @open=pair.open,@close=pair.close;
        @matched_spans.push(new Matched(@open.with_hi(@close.lo()),@same_indentation_level(@sm,@open,@close)));
    }
    @matched_spans.sort((a,b)=>a.span.lo()-b.span.lo());
    for(let @i=0;@i<@matched_spans.length;@i++){
        let {span:@block_span,same_ident}=@matched_spans[@i];
        if(same_ident){
            for(let @j=@i+1;@j<@matched_spans.length;@j++){
                let inner=@matched_spans[@j];let {span:@inner_block,same_ident:@inner_same_ident}=inner;
                if(@block_span.contains(@inner_block)&&!@inner_same_ident){
                    inner.same_ident=true;
                }
            }
        }
    }
    let @candidate_span:Span|null=null;
    for(const row of @matched_spans)if(!row.same_ident)@candidate_span=row.span;
    if(@candidate_span){
        let @block_span=@candidate_span;
        @err.span_label(@block_span.shrink_to_lo(),%label0);
        @err.span_label(@block_span.shrink_to_hi(),%label1,);
        if(@delim===Delimiter.Brace){
            for(let span of @diag_info.empty_block_spans){
                if(@block_span.contains(span)){
                    @err.span_label(span,%label2);
                    break;
                }
            }
        }
    }else{
        let @parent=@diag_info.matching_block_spans[@diag_info.matching_block_spans.length-1];
        if(@parent&&!@diag_info.open_delimiters.length&&@diag_info.empty_block_spans.every(@sp=>!@sp.eq(@parent.open.to(@parent.close)))){
            @err.span_label(@parent.open,%label3);
            @err.span_label(@parent.close,%label4);
        }
    }
    for(let span of @diag_info.if_let_chain_hint_spans){
        @err.span_label(span,%label5);
    }
}`);
  const a4=read(m.items[4].body,`pub(crate) fn @make_errors_for_mismatched_closing_delims<'@psess>(
    @unmatcheds: &[UnmatchedDelim],
    @psess: &'@psess ParseSess,
) -> Vec<Diag<'@psess>> {
    @unmatcheds
        .iter()
        .filter_map(|unmatched| {
            let @found_delim = unmatched.found_delim?;
            let mut spans = vec![unmatched.found_span];
            if let Some(@sp) = unmatched.unclosed_span {
                spans.push(@sp);
            };
            let @err = @psess.dcx().create_err(MismatchedClosingDelimiter {
                spans,
                delimiter: pprust::token_kind_to_string(&@found_delim.as_close_token_kind())
                    .to_string(),
                unmatched: unmatched.found_span,
                opening_candidate: unmatched.candidate_span,
                unclosed: unmatched.unclosed_span,
            });
            Some(@err)
        })
        .collect()
}`);
  const t4=emit(a4,`export function @make_errors_for_mismatched_closing_delims(@unmatcheds:DelimBuffer,@psess:ParseSess):Vec<Diag>{
    let result:Diag[]=[];
    for(let unmatched of @unmatcheds.rows){
        let @found_delim=unmatched.found_delim;
        if(@found_delim===null)continue;
        let spans=[unmatched.found_span];
        let @sp=unmatched.unclosed_span;
        if(@sp){spans.push(@sp);}
        let @err=@psess.dcx().create_err(MismatchedClosingDelimiter({
            spans,
            delimiter:pprust.token_kind_to_string(as_close_token_kind(@found_delim)).toString(),
            unmatched:unmatched.found_span,
            opening_candidate:unmatched.candidate_span,
            unclosed:unmatched.unclosed_span,
        }));
        result.push(@err)
    }
    return result
}`);
  distinct([a0.TokenTreeDiagInfo[0],a1.same_indentation_level[0],a2.report_missing_open_delim[0],a3.report_suspicious_mismatch_block[0],a4.make_errors_for_mismatched_closing_delims[0]]);
  const api=dependencies(get());
  return [...m.header,'import {Delimiter,DelimiterValue,Diag,ParseSess,Span,SourceMap,UnmatchedDelim,MismatchedClosingDelimiter,pprust,Vec,Option,bool,as_close_token_kind} from "' +api+'"',
    ...[t0,t1,t2,t3,t4].flatMap((code,i)=>[...m.items[i].docs,...m.items[i].comments,code]),...m.footer,""].join("\n");
}
