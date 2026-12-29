// Share the successful cursor/spacing translation with tree-fragment while
// preserving the Rust Result and every mismatch branch for full modules.
import {bind,inside,print,read} from "./choice-head";
import {definition,sections} from "./expansion-bridge";
import {item} from "./fragment";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {indent,stringToken} from "./record-code";
import type {RecordIndex} from "./record-index";
import {renderStream} from "./stream-fragment";
import {treeMethod} from "./tree-fragment";
import {need} from "./traversal-model";

function projection(ctx:RecordIndex){
  const s=ctx.scope;
  const token=definition(s,"Token","struct","rustc_ast::token");
  definition(s,"Delimiter","enum",token.id);
  definition(s,"token::Token","struct",token.id);
  const stream=definition(s,"TokenStream","struct","rustc_ast::tokenstream");
  for(const name of ["Spacing","TokenTree"])definition(s,name,"enum",stream.id);
  for(const name of ["DelimSpacing","DelimSpan"])definition(s,name,"struct",stream.id);
  for(const name of ["Token","Delimiter","TokenKind"])definition(stream,name,name==="Token"?"struct":"enum",token.id);
  const diagnostics=definition(s,"report_missing_open_delim","fn","rustc_parse::lexer::diagnostics");
  for(const name of ["report_suspicious_mismatch_block","same_indentation_level"])definition(s,name,"fn",diagnostics.id);
  const dep=ctx.load(diagnostics);
  need(dep&&["report_missing_open_delim","report_suspicious_mismatch_block","same_indentation_level"].every(key=>
    dep.includes("export function "+key+"("))&&dep.includes("export class TokenTreeDiagInfo "),"full delimiter diagnostics");
  const linked=ctx.link(diagnostics);
  // Lexer.next_token_from_cursor and the diagnostic context are borrowed
  // operations. No input goes through a second JS tokenizer.
  const lexer=definition(s,"Lexer","struct","rustc_parse::lexer");
  definition(s,"UnmatchedDelim","struct",lexer.id);
  definition(s,"Diag","struct","rustc_errors::diagnostic");
  signature(lexer,"fn next_token_from_cursor(&mut self)->(Token,bool)");
  signature(lexer,"fn dcx(&self)->DiagCtxtHandle<'psess>{self.psess.dcx()}");
  signature(lexer,"token:Token,diag_info:TokenTreeDiagInfo,");
  const sess=definition(lexer,"ParseSess","struct","rustc_session::parse");
  signature(sess,"pub fn source_map(&self)->&SourceMap");
  const map=definition(sess,"SourceMap","struct","rustc_span::source_map");
  signature(map,"pub fn is_multiline(&self,sp:Span)->bool");
  const dcx=definition(sess,"DiagCtxtHandle","struct","rustc_errors");
  signature(dcx,"pub fn struct_span_err(self,span:impl Into<MultiSpan>,msg:impl Into<DiagMessage>,)->Diag<'a>");
  // The only token passed to token_to_string is a checked closing delimiter.
  // Its call through PrintState selects the same fixed-token projection.
  const pretty=definition(s,"token_to_string","fn","rustc_ast_pretty::pprust");
  const state=definition(pretty,"State","struct",pretty.id+"::state");
  signature(pretty,"pub fn token_to_string(token:&Token)->Cow<'static,str>{State::new().token_to_string(token)}");
  signature(state,"fn token_to_string(&self,token:&tk::Token)->Cow<'static,str>{self.token_to_string_ext(token,false)}");
  signature(state,`fn token_to_string_ext(&self,token:&tk::Token,convert_dollar_crate:bool,)->Cow<'static,str>{
    let convert_dollar_crate=convert_dollar_crate.then_some(token.span);
    self.token_kind_to_string_ext(&token.kind,convert_dollar_crate)}`);
  const implementation=state.source().implementations.find(({row})=>row.includes("PrintState")&&
    bind(row,"impl<'a> PrintState<'a> for State<'a> @@body"));
  need(implementation&&!implementation.row.includes("token_to_string")&&!implementation.row.includes("token_to_string_ext"),
    "default token printer");
  const runtime=(name:string)=>ctx.runtimePath?.(s,name)??"@rc2ts/"+name;
  const streamHost=ctx.runtimePath?.(stream,"stream")??"@rc2ts/stream";
  ctx.provide(stream,"partial",renderStream(stream.source().tokens,streamHost).ts);
  const tok=ctx.relative(token,"partial");
  const types=ctx.relative(diagnostics,"api");
  ctx.provide(s,"api",`import {TokenKind,type Token} from "${tok}";
import {pprust,type Span,type Diag,type SourceMap} from "${types}";
import {Span as Base} from "${runtime("token-compat")}";
export function token_to_string(token:Token){
    const k=token.kind;
    if(typeof k!=="number"||k!==TokenKind.CloseBrace&&k!==TokenKind.CloseBracket&&k!==TokenKind.CloseParen)throw TypeError();
    return String(pprust.token_kind_to_string(k));
}
export class At implements Span {
    constructor(readonly raw:Base){}
    lo(){return this.raw.lo}
    with_hi(n:number){return new At(Base.with_hi(this.raw,n))}
    shrink_to_lo(){return new At(Base.shrink_to_lo(this.raw))}
    shrink_to_hi(){return new At(Base.shrink_to_hi(this.raw))}
    contains(other:At){return Base.contains(this.raw,other.raw)}
    to(other:At){return new At(Base.to(this.raw,other.raw))}
    eq(other:Span){return other instanceof At&&this.raw.lo===other.raw.lo&&this.raw.hi===other.raw.hi&&Base.ctxt(this.raw)===Base.ctxt(other.raw)}
}
export class BaseLexer {
    constructor(readonly cursor:{next_token_from_cursor():{tok:Token,space:boolean},readonly psess:{
        dcx():{struct_span_err(span:Span,message:string):Diag};
        source_map():SourceMap&{is_multiline(span:Span):boolean};
    }}){}
    get psess(){return this.cursor.psess}
    next_token_from_cursor(){return this.cursor.next_token_from_cursor()}
    dcx(){return this.psess.dcx()}
}
`);
  return [
    'import * as token from "'+tok+'";',
    'import {Delimiter,type DelimiterValue, type Token} from "'+tok+'";',
    'import {DelimSpacing,DelimSpan,Spacing,TokenStream,TokenTree} from "'+ctx.relative(stream,"partial")+'";',
    'import {Vec,debug_assert,Ok,Pair} from "'+runtime("stream")+'";',
    'import {token_to_string,BaseLexer,At} from "'+ctx.relative(s,"api")+'";',
    'import {TokenTreeDiagInfo,Matching,report_missing_open_delim,report_suspicious_mismatch_block,same_indentation_level} from "'+linked+'";',
    'import type {Diag} from "'+types+'";',
  ];
}

function strings(token:string){
  const s=stringToken(token);
  need(s!==undefined,"delimiter error message");
  return JSON.stringify(s);
}
export function treeRecovery(t:Row,get:()=>RecordIndex){
  if(!["Lexer","DelimSpacing","next_token_from_cursor","report_missing_open_delim","token_to_string"].every(key=>t.includes(key)))return;
  const m=sections(t);
  read(m.imports,`use rustc_ast::token::{self,Delimiter,Token};
    use rustc_ast::tokenstream::{DelimSpacing,DelimSpan,Spacing,TokenStream,TokenTree};
    use rustc_ast_pretty::pprust::token_to_string;use rustc_errors::Diag;
    use super::diagnostics::{report_missing_open_delim,report_suspicious_mismatch_block,same_indentation_level,};
    use super::{Lexer,UnmatchedDelim};`);
  need(m.items.length===1,"lexer implementation");
  const [impl]=m.items;
  const group=read(impl.body,"impl<'psess,'src> Lexer<'psess,'src> @@body");
  const methods=sections(inside(group.body)).items.map(x=>x.body);
  need(methods.length===7,"complete lexer methods");
  const head=`class Trees{constructor(readonly open_spacing:Spacing,readonly tts:TokenStream){}}
class Err{
    constructor(readonly error:Diag){}
}
export class Lexer extends BaseLexer{
    token!:Token;
    diag_info=new TokenTreeDiagInfo()`;
  const a0=read(methods[0],`pub(super) fn lex_token_trees(
        &mut self,
        @is_delimited: bool,
    ) -> Result<(Spacing, TokenStream), Diag<'psess>> {
        let open_spacing = self.bump_minimal();
        let mut @buf = Vec::new();
        loop {
            if let Some(@delim) = self.token.kind.open_delim() {
                debug_assert!(!matches!(@delim, Delimiter::Invisible(_)));
                @buf.push(match self.lex_token_tree_open_delim(@delim) {
                    Ok(val) => val,
                    Err(errs) => return Err(errs),
                })
            } else if let Some(@delim) = self.token.kind.close_delim() {
                debug_assert!(!matches!(@delim, Delimiter::Invisible(_)));
                return if @is_delimited {
                    Ok((open_spacing, TokenStream::new(@buf)))
                } else {
                    Err(self.close_delim_err(@delim))
                };
            } else if self.token.kind == token::Eof {
                return if @is_delimited {
                    Err(self.eof_err())
                } else {
                    Ok((open_spacing, TokenStream::new(@buf)))
                };
            } else {
                let (this_tok, this_spacing) = self.bump();
                @buf.push(TokenTree::Token(this_tok, this_spacing));
            }
        }
    }`);
  const t0=print(a0,`lex_token_trees(@is_delimited: boolean): Trees|Err {
    let self = this;
    let open_spacing = self.bump_minimal();
    let @buf = Vec.new<TokenTree>();
    for (;;) {
        let @delim = token.open_delim(self.token.kind);
        if (@delim !== null) {
            debug_assert(typeof @delim === "number");
            let result=self.lex_token_tree_open_delim(@delim);
            if(result instanceof Err)return result;
            @buf.push(result);
        } else if ((@delim = token.close_delim(self.token.kind)) !== null) {
            debug_assert(typeof @delim === "number");
            return @is_delimited ? Ok(new Trees(open_spacing,TokenStream.new(@buf))) : new Err(self.close_delim_err(@delim));
        } else if (self.token.kind === token.TokenKind.Eof) {
            return @is_delimited ? new Err(self.eof_err()) : Ok(new Trees(open_spacing,TokenStream.new(@buf)));
        } else {
            let { this_tok, this_spacing } = self.bump();
            @buf.push(TokenTree.Token(this_tok, this_spacing));
        }
    }
}`);
  const a1=read(methods[1],`fn lex_token_tree_open_delim(
        &mut self,
        @open_delim: Delimiter,
    ) -> Result<TokenTree, Diag<'psess>> {
        let @pre_span = self.token.span;
        self.diag_info.open_delimiters.push((@open_delim, self.token.span));
        let (open_spacing, @tts) = self.lex_token_trees( true)?;
        let @delim_span = DelimSpan::from_pair(@pre_span, self.token.span);
        let @sm = self.psess.source_map();
        let @close_spacing = if let Some(@close_delim) = self.token.kind.close_delim() {
            if @close_delim == @open_delim {
                self.diag_info.open_delimiters.pop().unwrap();
                let @close_delimiter_span = self.token.span;
                if @tts.is_empty() && @close_delim == Delimiter::Brace {
                    let @empty_block_span = @pre_span.to(@close_delimiter_span);
                    if !@sm.is_multiline(@empty_block_span) {
                        self.diag_info.empty_block_spans.push(@empty_block_span);
                    }
                }
                if Delimiter::Brace == @open_delim {
                    self.diag_info.matching_block_spans.push((@pre_span, @close_delimiter_span));
                }
                if Delimiter::Brace == @open_delim
                    && let Some(TokenTree::Token(@tok, _)) = @tts.iter().next()
                    && matches!(@tok.kind, token::AndAnd | token::OrOr)
                {
                    self.diag_info.if_let_chain_hint_spans.push(@tok.span);
                }
                self.bump_minimal()
            } else {
                let mut @unclosed_delimiter = None;
                let mut @candidate = None;
                if self.diag_info.last_unclosed_found_span != Some(self.token.span) {
                    self.diag_info.last_unclosed_found_span = Some(self.token.span);
                    if let Some(&(_, sp)) = self.diag_info.open_delimiters.last() {
                        @unclosed_delimiter = Some(sp);
                    };
                    for (delimiter, @delimiter_span) in &self.diag_info.open_delimiters {
                        if same_indentation_level(@sm, self.token.span, *@delimiter_span)
                            && delimiter == &@close_delim
                        {
                            @candidate = Some(*@delimiter_span);
                        }
                    }
                    self.diag_info.open_delimiters.pop().unwrap();
                    self.diag_info.unmatched_delims.push(UnmatchedDelim {
                        found_delim: Some(@close_delim),
                        found_span: self.token.span,
                        unclosed_span: @unclosed_delimiter,
                        candidate_span: @candidate,
                    });
                } else {
                    self.diag_info.open_delimiters.pop();
                }
                if !self.diag_info.open_delimiters.iter().any(|&(d, _)| d == @close_delim) {
                    self.bump_minimal()
                } else {
                    Spacing::Alone
                }
            }
        } else {
            assert_eq!(self.token.kind, token::Eof);
            Spacing::Alone
        };
        let spacing = DelimSpacing::new(open_spacing, @close_spacing);
        Ok(TokenTree::Delimited(@delim_span, spacing, @open_delim, @tts))
    }`);
  const t1=print(a1,`lex_token_tree_open_delim(@open_delim: DelimiterValue):TokenTree|Err {
    let self = this;
    let @pre_span=new At(self.token.span);
    self.diag_info.open_delimiters.push([@open_delim,@pre_span]);
    let result=self.lex_token_trees(true);
    if(!(result instanceof Trees))return result;
    let open_spacing=result.open_spacing;let @tts=result.tts;
    let @delim_span=DelimSpan.from_pair(@pre_span.raw,self.token.span);
    let @sm=self.psess.source_map();
    let @close_spacing:Spacing;
    let @close_delim=token.close_delim(self.token.kind);
    if(@close_delim!==null){
        if(@close_delim===@open_delim){
            if(!self.diag_info.open_delimiters.pop())throw Error();
            let @close_delimiter_span=new At(self.token.span);
            if(@tts.is_empty()&&@close_delim===Delimiter.Brace){
                let @empty_block_span=@pre_span.to(@close_delimiter_span);
                if(!@sm.is_multiline(@empty_block_span)){
                    self.diag_info.empty_block_spans.push(@empty_block_span);
                }
            }
            if(Delimiter.Brace===@open_delim){
                self.diag_info.matching_block_spans.push(new Matching(@pre_span, @close_delimiter_span));
                let first=@tts.iter().next();
                if(first instanceof Pair){
                    let @tok=first.first;
                    if(@tok.kind===token.TokenKind.AndAnd||@tok.kind===token.TokenKind.OrOr)
                        self.diag_info.if_let_chain_hint_spans.push(new At(@tok.span));
                }
            }
            @close_spacing=self.bump_minimal()
        }else{
            let @unclosed_delimiter=null,@candidate=null;
            let found_span=new At(self.token.span);
            if(!self.diag_info.last_unclosed_found_span?.eq(found_span)){
                self.diag_info.last_unclosed_found_span=found_span;
                let last=self.diag_info.open_delimiters.at(-1);
                if(last)@unclosed_delimiter=last[1];
                for(let [delimiter,@delimiter_span] of self.diag_info.open_delimiters){
                    if(same_indentation_level(@sm,found_span,@delimiter_span)&&delimiter===@close_delim)
                        @candidate=@delimiter_span;
                }
                if(!self.diag_info.open_delimiters.pop())throw Error();
                self.diag_info.unmatched_delims.push({found_delim:@close_delim,found_span,
                    unclosed_span:@unclosed_delimiter,candidate_span:@candidate});
            }else self.diag_info.open_delimiters.pop();
            let present=false;for(const frame of self.diag_info.open_delimiters)if(frame[0]===@close_delim){present=true;break}
            if(!present){
                @close_spacing=self.bump_minimal()
            }else @close_spacing=Spacing.Alone
        }
    }else{
        if(self.token.kind!==token.TokenKind.Eof)throw Error()
        @close_spacing=Spacing.Alone
    }
    let spacing = DelimSpacing.new(open_spacing, @close_spacing);
    return Ok(TokenTree.Delimited(@delim_span, spacing, @open_delim, @tts));
}`);
  const a5=read(methods[5],`fn eof_err(&mut self) -> Diag<'psess> {
        const @UNCLOSED_DELIMITER_SHOW_LIMIT: usize = @@limit;
        let @msg = @@message;
        let mut @err = self.dcx().struct_span_err(self.token.span, @msg);
        let @len = usize::min(@UNCLOSED_DELIMITER_SHOW_LIMIT, self.diag_info.open_delimiters.len());
        for &(_, span) in &self.diag_info.open_delimiters[..len] {
            @err.span_label(span, @@label);
            self.diag_info.unmatched_delims.push(UnmatchedDelim {
                found_delim: None,
                found_span: self.token.span,
                unclosed_span: Some(span),
                candidate_span: None,
            });
        }
        if let Some((_, span)) = self.diag_info.open_delimiters.get(@UNCLOSED_DELIMITER_SHOW_LIMIT)
            && self.diag_info.open_delimiters.len() >= @UNCLOSED_DELIMITER_SHOW_LIMIT + 2
        {
            @err.span_label(
                *span,
                format!(
                    "another {} unclosed delimiters begin from here",
                    self.diag_info.open_delimiters.len() - @UNCLOSED_DELIMITER_SHOW_LIMIT
                ),
            );
        }
        if let Some((delim, _)) = self.diag_info.open_delimiters.last() {
            report_suspicious_mismatch_block(
                &mut @err,
                &self.diag_info,
                self.psess.source_map(),
                *delim,
            )
        }
        @err
    }`);
  const n=Number(a5.limit[0]);
  need(/^\d+$/.test(a5.limit[0])&&Number.isSafeInteger(n+2),"delimiter display limit");
  const t5=print(a5,`eof_err(){
    let self=this;
    const @UNCLOSED_DELIMITER_SHOW_LIMIT=${n};
    let @msg=${strings(a5.message[0])};
    let @err=self.dcx().struct_span_err(new At(self.token.span),@msg);
    let @len=Math.min(@UNCLOSED_DELIMITER_SHOW_LIMIT,self.diag_info.open_delimiters.length);
    for(let [_,span] of self.diag_info.open_delimiters.slice(0,@len)){
        @err.span_label(span,${strings(a5.label[0])});
        self.diag_info.unmatched_delims.push({found_delim:null,found_span:new At(self.token.span),
            unclosed_span:span,candidate_span:null});
    }
    let next=self.diag_info.open_delimiters[@UNCLOSED_DELIMITER_SHOW_LIMIT]
    if(next&&self.diag_info.open_delimiters.length>=@UNCLOSED_DELIMITER_SHOW_LIMIT+2){
        @err.span_label(next[1],"another "+(self.diag_info.open_delimiters.length-@UNCLOSED_DELIMITER_SHOW_LIMIT)+" unclosed delimiters begin from here");
    }
    let last=self.diag_info.open_delimiters.at(-1)
    if(last)report_suspicious_mismatch_block(@err,self.diag_info,self.psess.source_map(),last[0]);
    return @err
}`);
  const a6=read(methods[6],`fn close_delim_err(&mut self, @delim: Delimiter) -> Diag<'psess> {
        let @token_str = token_to_string(&self.token);
        let @msg = format!(@@message);
        let mut @err = self.dcx().struct_span_err(self.token.span, @msg);
        if !report_missing_open_delim(&mut @err, &mut self.diag_info.unmatched_delims) {
            report_suspicious_mismatch_block(
                &mut @err,
                &self.diag_info,
                self.psess.source_map(),
                @delim,
            );
        }
        @err.span_label(self.token.span, @@label);
        @err
    }`);
  const [prefix,suffix,...rest]=(stringToken(a6.message[0])??"").split("{"+a6.token_str[0]+"}");
  need(suffix!==undefined&&!rest.length&&!/[{}]/.test(prefix+suffix),"token format");
  const t6=print(a6,`close_delim_err(@delim:DelimiterValue){
    let self=this;
    let @token_str=token_to_string(self.token);
    let @msg=${JSON.stringify(prefix)}+@token_str+${JSON.stringify(suffix)};
    let @err=self.dcx().struct_span_err(new At(self.token.span),@msg)
    if(!report_missing_open_delim(@err,self.diag_info.unmatched_delims)){
        report_suspicious_mismatch_block(@err,self.diag_info,self.psess.source_map(),@delim);
    }
    @err.span_label(new At(self.token.span),${strings(a6.label[0])});
    return @err
}`);
  read(methods[2],`fn bump(&mut self)->(Token,Spacing){
    let (this_spacing,next_tok)=loop{
      let (next_tok,@space)=self.next_token_from_cursor();
      if @space{break (Spacing::Alone,next_tok);}
      else if let Some(@glued)=self.token.glue(&next_tok){self.token=@glued;}
      else{let this_spacing=self.calculate_spacing(&next_tok);break (this_spacing,next_tok);}
    };
    let this_tok=std::mem::replace(&mut self.token,next_tok);(this_tok,this_spacing)}`);
  read(methods[3],`fn bump_minimal(&mut self)->Spacing{
    let (next_tok,@space)=self.next_token_from_cursor();
    let this_spacing=if @space{Spacing::Alone}else{self.calculate_spacing(&next_tok)};
    self.token=next_tok;this_spacing}`);
  read(methods[4],`fn calculate_spacing(&self,@next:&Token)->Spacing{
    if @next.is_punct(){Spacing::Joint}else if *@next==token::Eof{Spacing::Alone}else{Spacing::JointHidden}}`);
  const movement=methods.slice(2,5).map((row,i)=>{
    const m=item(row,"fn",["bump","bump_minimal","calculate_spacing"][i]);
    need(m.tokens.length===row.length,"movement method");
    return treeMethod(m.head,m.body);
  });
  const imports=projection(get());
  return [...m.header,...imports,...impl.docs,...impl.comments,head,
    ...[t0,t1,...movement,t5,t6].map(code=>indent(code)),"}",...m.footer,""].join("\n");
}
