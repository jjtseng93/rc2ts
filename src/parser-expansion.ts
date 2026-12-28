// Recoverable token-stream parser calls in built-in expansions. A parser and
// diagnostics belong to the borrowed ExtCtxt. Keep its result and error type
// through the whole call, especially through the two early-return paths.
import {definition,distinct,macroDependencies,sections} from "./expansion-bridge";
import {signature} from "./lint-handler";
import type {Row} from "./item-syntax";
import {stringToken} from "./record-code";
import type {RecordIndex} from "./record-index";
import {shape,requireShape,type Capture} from "./record-repetitions";
import {need} from "./traversal-model";
import {itemExpansion} from "./parser-item-expansion";

type Parts=ReturnType<typeof sections>;
const q=JSON.stringify;
function dependencies(ctx:RecordIndex){
  const s=ctx.scope,{base,span}=macroDependencies(ctx);
  definition(s,"DummyResult","struct",base.id);
  definition(s,"ast","mod","rustc_ast");
  const ast=definition(s,"ast::ItemKind","enum","rustc_ast::ast");
  const tok=definition(s,"token","mod","rustc_ast").child("token");
  const parser=definition(s,"rustc_parse::parser::Parser","struct","rustc_parse::parser");
  const diag=definition(s,"rustc_errors::Diag","struct","rustc_errors::diagnostic");
  signature(base,"pub fn new_parser_from_tts(&self, stream:TokenStream)->Parser<'a>");
  signature(base,"pub fn dcx(&self)->DiagCtxtHandle<'a>");
  signature(base,"pub fn any(span:Span, guar:ErrorGuaranteed)->Box<dyn MacResult+'static>");
  signature(diag,"pub fn emit_err(mut self)->ErrorGuaranteed");
  signature(diag.parent?.(),"pub type PResult<'a,T>=Result<T,Diag<'a>>;");
  signature(tok,"pub use TokenKind::*;");
  signature(tok,"pub kind:TokenKind,");
  need(tok?.source().items.get("TokenKind")?.row.includes("Eof")&&s.prelude("Ok")&&s.prelude("Err")&&
    s.prelude("Some")&&s.prelude("Box"),"parser dependency");
  signature(parser,"pub token:Token");
  return {base,span,parser,ast,diag};
}

function strings(body:Row,a:Capture,form:string){
  const values:Row=[];
  const tokens=body.map(t=>{
    const value=stringToken(t);
    if(value===undefined)return t;
    values.push(value);
    return q("$"+(values.length-1));
  });
  requireShape(tokens,form,a);
  return values;
}
function annotate(ctx:RecordIndex,r:Parts){
  const s=ctx.scope,{base,parser,ast,diag}=dependencies(ctx);
  definition(s,"Expr","struct",ast.id);
  definition(s,"CoroutineMarker","struct",ast.id);
  definition(s,"CoroutineKind","enum",ast.id);
  definition(s,"base::MacEager","struct",base.id);
  definition(s,"PResult","type","rustc_errors");
  signature(ast,"pub fn new(kind:CoroutineKind,span:Span)->Self");
  signature(ast,"pub coroutine_marker:Option<CoroutineMarker>");
  signature(ast,"Closure(Box<Closure>),");
  signature(base,"pub fn expr(v:Box<ast::Expr>)->Box<dyn MacResult>");
  signature(diag.parent?.(),"pub fn span_err(self, span:impl Into<MultiSpan>, msg:impl Into<DiagMessage>,)->ErrorGuaranteed");
  signature(parser.child("expr"),"pub fn parse_expr(&mut self)->PResult<'a, Box<Expr>>");
  signature(parser,"pub fn unexpected(&mut self)->PResult<'a, ()>{self.unexpected_any()}");
  // unexpected_any has no success path, even after recovery.
  signature(parser,"match self.expect_one_of(&[],&[]){Err(e)=>Err(e),Ok(_)=>FatalError.raise(),}");
  const [outer,inner]=r.items;
  const a:Capture=Object.create(null);
  requireShape(outer.body,"pub(crate) fn @entry<'@life>(@cx:&'@life mut ExtCtxt<'_>,@sp:Span,@tt:TokenStream,)->MacroExpanderResult<'@life>{"+
    "let @out=match @parse(@cx,@sp,@tt){Ok(@ok)=>@ok,Err(@err)=>{return ExpandResult::Ready(DummyResult::any(@sp,@err.emit_err()));}};"+
    "ExpandResult::Ready(base::MacEager::expr(@out))}",a);
  const b:Capture={parse:a.parse};
  const [duplicate,invalid]=strings(inner.body,b,"fn @parse<'@life>(@cx:&mut ExtCtxt<'@life>,@span:Span,@stream:TokenStream,)->PResult<'@life,Box<Expr>>{"+
    "let mut @parser=@cx.new_parser_from_tts(@stream);let @marker=Some(CoroutineMarker::new(CoroutineKind::@kind,@span));"+
    "let mut @value=@parser.parse_expr()?;match &mut @value.kind{ast::ExprKind::Closure(@c)=>{"+
    'if let Some(@old)=@c.coroutine_marker{@cx.dcx().span_err(@old.span,"$0");}'+
    "@c.coroutine_marker=@marker;if @parser.token!=token::Eof{@parser.unexpected()?;}Ok(@value)}"+
    '_=>{@cx.dcx().span_err(@value.span,"$1");Err(@parser.unexpected().unwrap_err())}}}');
  need(s.variant(["CoroutineKind",b.kind])?.owner===ast,"coroutine variant");
  const {entry,parse,out,sp,tt}=a,{cx,span,stream,parser:p,marker,old,c,value}=b;
  const imports=["CoroutineKind","CoroutineMarker","Box","Expr","TokenStream","Span","token","PResult","ExtCtxt","MacroExpanderResult",
    "MacEager","DummyResult","ExpandResult",entry,parse];
  distinct([...imports,a.cx,sp,tt,out]);
  distinct([...imports,cx,span,stream,p,marker,old,c,value]);
  const spec=ctx.inputs(s,[
    'import type {TokenStream, Token, Span, Expr, PResult} from "@rc2ts/expand";',
    'interface Parser {',
    '    readonly token: Token;',
    '    parse_expr(): PResult<Expr>;',
    '    unexpected(): Extract<PResult<never>, {ok:false}>;',
    '}',
    'export interface ExtCtxt {',
    '    new_parser_from_tts(stream: TokenStream): Parser;',
    '    dcx(): {span_err(span: Span, message: string): SyntaxError};',
    '}',''
  ].join("\n"));
  return [...r.header,'import { TokenStream, CoroutineKind, CoroutineMarker, Expr, token, Box, PResult, DummyResult, ExpandResult, MacEager, MacroExpanderResult, Span } from "@rc2ts/expand";',
    'import type { ExtCtxt } from '+q(spec)+';',"",...outer.docs,
    "export function "+entry+"("+a.cx+": ExtCtxt, "+sp+": Span, "+tt+": TokenStream): MacroExpanderResult {",
    ...outer.comments.map(t=>"    "+t),
    "    let "+out+" = "+parse+"("+[a.cx,sp,tt].join(", ")+");",
    "    if (!"+out+".ok) return ExpandResult.Ready(DummyResult.any("+sp+", "+out+".error.emit_err()));",
    "    return ExpandResult.Ready(MacEager.expr("+out+".value));","}","",...inner.docs,
    "function "+parse+"("+cx+": ExtCtxt, "+span+": Span, "+stream+": TokenStream): PResult<Box<Expr>> {",
    ...inner.comments.map(t=>"    "+t),
    "    let "+p+" = "+cx+".new_parser_from_tts("+stream+");",
    "    let "+marker+" = CoroutineMarker.new(CoroutineKind."+b.kind+", "+span+");",
    "    let "+value+" = "+p+".parse_expr();",
    "    if (!"+value+".ok) return "+value+";",
    '    if ('+value+'.value.kind.tag === "Closure") {',
    "        let "+c+" = "+value+".value.kind.closure;",
    "        let "+old+" = "+c+".coroutine_marker;",
    "        if ("+old+") "+cx+".dcx().span_err("+old+".span, "+q(duplicate)+");",
    "        "+c+".coroutine_marker = "+marker+";",
    "        if ("+p+".token.kind !== token.Eof) return "+p+".unexpected();",
    "        return "+value+";","    }",
    "    "+cx+".dcx().span_err("+value+".value.span, "+q(invalid)+");",
    "    return "+p+".unexpected();","}",...r.footer,""].join("\n");
}

export function parserExpansion(input:Row,index:(()=>RecordIndex)|undefined){
  if(!index||!input.includes("MacroExpanderResult")||!input.includes("new_parser_from_tts"))return;
  const r=sections(input);
  if(r.items.length===2&&shape(r.imports,"use rustc_ast::tokenstream::TokenStream;use rustc_ast::{CoroutineKind, CoroutineMarker, Expr, ast, token};"+
    "use rustc_errors::PResult;use rustc_expand::base::{self, DummyResult, ExpandResult, ExtCtxt, MacroExpanderResult};use rustc_span::Span;"))
    return annotate(index(),r);
  if(r.items.length===1&&shape(r.imports,"use rustc_ast::tokenstream::TokenStream;use rustc_ast::{AttrVec,ast,token};"+
    "use rustc_expand::base::{DummyResult,ExpandResult,ExtCtxt,MacEager,MacroExpanderResult};use rustc_span::Span;"+
    "use smallvec::SmallVec;use crate::diagnostics;")){
    const ctx=index();
    return itemExpansion(ctx,r,dependencies(ctx));
  }
}
