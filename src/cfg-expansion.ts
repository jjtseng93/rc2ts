import type {RecordIndex} from "./record-index";
import type {Row} from "./item-syntax";
import {requireShape,shape} from "./record-repetitions";
import {sections,definition,distinct,macroDependencies} from "./expansion-bridge";
import {localModule} from "./scalar-cursor";
import {signature,variantTags} from "./lint-handler";
import {need} from "./traversal-model";

export function attributeInputs(s:RecordIndex["scope"]){
  const path=definition(s,"AttrPath","struct","rustc_attr_ir::attr");
  signature(path,"pub struct AttrPath{pub segments:Box<[Symbol]>,pub span:Span,}");
  const target=definition(s,"AstTarget","enum","rustc_attr_ir::target");
  definition(s,"Target","enum",target.id);
  signature(target,"None(Target),");
  const parsed=definition(s,"ParsedDescription","enum","rustc_attr_parsing::diagnostics");
  const safety=definition(s,"AttributeSafety","enum","rustc_attr_parsing::attributes");
  const emit=definition(s,"ShouldEmit","enum","rustc_attr_parsing::context");
  signature(emit,"ErrorsAndLints{recovery:Recovery,},");
  const meta=definition(s,"MetaItemOrLitParser","enum","rustc_attr_parsing::parser");
  definition(s,"AllowExprMetavar","enum",meta.id);
  signature(meta,`pub fn parse_single<'sess>(parser:&mut Parser<'sess>,should_emit:ShouldEmit,
    allow_expr_metavar:AllowExprMetavar,)->PResult<'sess,MetaItemOrLitParser>`);
  const intf=definition(s,"AttributeParser","struct","rustc_attr_parsing::interface");
  signature(intf,`pub fn parse_single_args<T,I>(sess:&'sess Session,attr_span:Span,inner_span:Span,
    attr_style:AttrStyle,attr_path:AttrPath,attr_safety:Option<Safety>,expected_safety:AttributeSafety,
    parsed_description:ParsedDescription,target_span:Span,target_node_id:NodeId,ast_target:AstTarget<'_>,
    features:Option<&'sess Features>,should_emit:ShouldEmit,args:&I,
    parse_fn:fn(cx:&mut AcceptContext<'_,'_>,item:&I)->T,template:&AttributeTemplate,)->T`);
  const cfg=definition(s,"parse_cfg_entry","fn","rustc_attr_parsing::attributes::cfg");
  signature(cfg,"pub fn parse_cfg_entry(cx:&mut AcceptContext<'_,'_>,item:&MetaItemOrLitParser,)->Result<CfgEntry,AttrErrorGuaranteed>");
  return {cfg,target,parsed,safety,emit,meta};
}

function inputs(ctx:RecordIndex){
  const s=ctx.scope,{base}=macroDependencies(ctx);
  definition(s,"DummyResult","struct",base.id);
  definition(s,"MacEager","struct",base.id);
  definition(s,"ErrorGuaranteed","struct","rustc_span");
  signature(base,"pub fn any(span:Span,guar:ErrorGuaranteed)->Box<dyn MacResult+'static>");
  signature(base,"pub fn expr(v:Box<ast::Expr>)->Box<dyn MacResult>");
  signature(base,"pub fn new_parser_from_tts(&self,stream:TokenStream)->Parser<'a>");
  signature(base,"pub fn with_def_site_ctxt(&self,span:Span)->Span");
  signature(base,"pub fn dcx(&self)->DiagCtxtHandle<'a>");
  signature(base.parent?.()?.child("build"),"pub fn expr_bool(&self,span:Span,value:bool)->Box<ast::Expr>");
  const parser=definition(s,"Recovery","enum","rustc_parse::parser");
  signature(parser,"pub enum Recovery{Allowed,Forbidden,}");
  signature(parser,"pub fn eat(&mut self,exp:ExpTokenPair)->bool");
  const exp=s.macro(["exp"]);
  need(exp?.owner.id===parser.id+"::token_type"&&["Comma","Eof"].every(name=>
    s.expand(["exp"],[name])?.join("")==="exp!(@tok,"+name+")"),"parser token pairs");
  const token=definition(s,"token::Token","struct","rustc_ast::token");
  signature(token,"pub use TokenKind::*;");
  const ast=definition(s,"AttrStyle","enum","rustc_ast::ast");
  signature(ast,"pub enum AttrStyle{Outer,Inner,}");
  const name=s.find(["sym","cfg"]);
  need(name?.owner.id==="rustc_span::symbol::sym_generated"&&name.symbolValue==="cfg","configuration symbol");
  const {cfg,target,parsed,safety,emit,meta}=attributeInputs(s);
  definition(s,"attr::eval_config_entry","fn",cfg.id);
  definition(s,"CFG_TEMPLATE","const",cfg.id);
  definition(s,"CfgEntry","enum","rustc_ast::attr::data_structures");
  signature(cfg,"pub fn eval_config_entry(sess:&Session,cfg_entry:&CfgEntry)->EvalConfigResult");
  signature(cfg,"pub fn as_bool(&self)->bool");
  const template=definition(s,"rustc_attr_parsing::AttributeTemplate","struct","rustc_attr_parsing::template");
  need(cfg.macro(["template"])?.owner.id===template.id,"attribute template macro");
  signature(template,"(List:$descr:expr,$link:literal)=>{$crate::template!(@ false,Some($descr),&[],None,Some($link))};");
  const row=cfg.source().tokens;
  const at=row.findIndex((t,i)=>t==="CFG_TEMPLATE"&&row[i-1]==="const"&&row[i-2]==="pub");
  const docs=at>=0&&row.slice(at,row.indexOf(";",at)).filter(t=>t.startsWith('"'));
  need(docs&&docs.length===2&&docs.every(t=>/^"[^"\\]*"$/.test(t)),"list template");
  signature(cfg,`pub const CFG_TEMPLATE:AttributeTemplate=template!(List:&[${docs[0]}],${docs[1]});`);
  need(["Some","None","Ok","Err","Result","vec"].every(t=>s.prelude(t))&&!s.macro(["vec"]),"cfg prelude");
  const d=definition(s,"diagnostics::RequiresCfgPattern","struct","rustc_builtin_macros::diagnostics");
  definition(s,"diagnostics::OneCfgPattern","struct",d.id);
  const text=(name:string,count:number)=>{
    const values=d.source().items.get(name)?.row.filter(t=>t.startsWith('"'));
    need(values&&values.length===count&&values.every(t=>/^"[^"\\{}]*"$/.test(t)),"pattern diagnostic");
    signature(d,`#[derive(Diagnostic)]#[diag(${values[0]})]pub(crate)struct ${name}{
      #[primary_span] ${count>1?"#[label("+values[1]+")]":""} pub(crate)span:Span,}`);
    return values;
  };
  const [missing,label]=text("RequiresCfgPattern",2),[extra]=text("OneCfgPattern",1);
  return {target,parsed,safety,emit,meta,missing,label,extra,docs};
}
function provide(ctx:RecordIndex){
  const {target,parsed,safety,emit,meta,missing,label,extra,docs}=inputs(ctx);
  ctx.provide(ctx.scope,"api",`import {type Expr, type TokenStream, type Span} from "@rc2ts/expand";
import {type Parser, type AttributeTemplate, type Features, type Session, AttrStyle, Recovery} from "@rc2ts/expand/parser";
export {DummyResult, ExpandResult, MacEager, type MacroExpanderResult, token, sym, Some, None} from "@rc2ts/expand";
export {exp, Recovery, AttrStyle} from "@rc2ts/expand/parser";
export type {TokenStream, Span, AttributeTemplate, Features, Session};
export type ErrorGuaranteed=SyntaxError;

export interface CfgEntry { span():Span }
export interface MetaItem { span():Span }
export interface AttrPath { segments:string[]; span:Span }
export function AttrPath(fields:AttrPath){return fields;}
${variantTags(target,"Target")}
${variantTags(target,"AstTarget","AstKind")}
${variantTags(safety,"AttributeSafety")}
${variantTags(parsed,"ParsedDescription")}
${variantTags(emit,"ShouldEmit","Emission")}
${variantTags(meta,"AllowExprMetavar")}
export const AstTarget={None:(target:Target)=>({tag:AstKind.None,target})};
export const ShouldEmit={ErrorsAndLints:({recovery}:{recovery:Recovery})=>({tag:Emission.ErrorsAndLints,recovery})};
export type AstTarget=ReturnType<typeof AstTarget.None>;
export type ShouldEmit=ReturnType<typeof ShouldEmit.ErrorsAndLints>;
export const CFG_TEMPLATE:AttributeTemplate={
    word:false,list:[${docs[0]}],one_of:[],name_value_str:null,docs:${docs[1]},
};
export class PatternError {
    constructor(readonly span:Span,readonly message:string,readonly label?:string){}
}
export const diagnostics={
    RequiresCfgPattern:({span}:{span:Span})=>new PatternError(span,${missing},${label}),
    OneCfgPattern:({span}:{span:Span})=>new PatternError(span,${extra}),
};
export interface ExtCtxt {
    readonly sess:Session;
    readonly ecfg:{features:Features};
    readonly current_expansion:{lint_node_id:number};
    with_def_site_ctxt(span:Span):Span;
    new_parser_from_tts(stream:TokenStream):Parser;
    dcx():{emit_err(d:PatternError):ErrorGuaranteed};
    expr_bool(span:Span,value:boolean):Expr;
}
class Value<T>{constructor(readonly Ok:T){}}
class Failure<E>{constructor(readonly Err:E){}}
export type Result<T,E>=Value<T>|Failure<E>;
export function Ok<T>(value:T){return new Value(value);}
export function Err<E>(error:E){return new Failure(error);}
export class MetaError{constructor(readonly Err:Diagnostic){}}
export class EntryError{constructor(readonly Err:AttrError){}}
export class ParsedMeta{
    constructor(readonly result:Value<MetaItem>|MetaError){}
    map_err=<F>(f:(error:Diagnostic)=>F):Result<MetaItem,F>=>{
        const r=this.result;
        return r instanceof MetaError?Err(f(r.Err)):r;
    }
}
export class ParsedCfg{
    constructor(readonly result:Value<CfgEntry>|EntryError){}
    map_err=<F>(f:(error:AttrError)=>F):Result<CfgEntry,F>=>{
        const r=this.result;
        return r instanceof EntryError?Err(f(r.Err)):r;
    }
}
export interface Diagnostic {emit_err():ErrorGuaranteed}
export interface AttrError {unwrap():ErrorGuaranteed}
export interface AcceptContext {readonly attr_span:Span}
type Check=(cx:AcceptContext,item:MetaItem)=>ParsedCfg;
export interface attr {
    MetaItemOrLitParser:{
        parse_single(parser:Parser,emit:ShouldEmit,allow:AllowExprMetavar):ParsedMeta;
    };
    AttributeParser:{
        parse_single_args(
            sess:Session,attr_span:Span,inner_span:Span,style:AttrStyle,path:AttrPath,safety:null,
            expected:AttributeSafety,description:ParsedDescription,target_span:Span,node:number,
            target:AstTarget,features:Features|null,emit:ShouldEmit,args:MetaItem,parse:Check,template:AttributeTemplate,
        ):ParsedCfg;
    };
    parse_cfg_entry:Check;
    eval_config_entry(sess:Session,cfg:CfgEntry):{as_bool():boolean};
}
`);
}
export function configMacro(input:Row,get:(()=>RecordIndex)|undefined){
  if(!get||!input.includes("parse_single_args")||!input.includes("eval_config_entry"))return;
  const {items,imports,header,footer}=sections(input);
  if(items.length!==2||!shape(imports,`use rustc_ast::tokenstream::TokenStream;
use rustc_ast::{AttrStyle, token};
use rustc_attr_ir::target::{AstTarget, Target};
use rustc_attr_ir::{AttrPath, CfgEntry};
use rustc_attr_parsing::parser::{AllowExprMetavar, MetaItemOrLitParser};
use rustc_attr_parsing::{
    self as attr, AttributeParser, AttributeSafety, CFG_TEMPLATE, ParsedDescription, ShouldEmit,
    parse_cfg_entry,
};
use rustc_expand::base::{DummyResult, ExpandResult, ExtCtxt, MacEager, MacroExpanderResult};
use rustc_parse::exp;
use rustc_parse::parser::Recovery;
use rustc_span::{ErrorGuaranteed, Span, sym};

use crate::diagnostics;`))return;
  const a:Record<string,string>={};
  requireShape(items.flatMap(i=>i.body),`pub(crate) fn @expand_cfg(
    @cx: &mut ExtCtxt<'_>,
    @sp: Span,
    @tts: TokenStream,
) -> MacroExpanderResult<'static> {
    let @sp = @cx.with_def_site_ctxt(@sp);

    ExpandResult::Ready(match @parse_cfg(@cx, @sp, @tts) {
        Ok(@cfg) => {
            let @matches_cfg = attr::eval_config_entry(@cx.sess, &@cfg).as_bool();

            MacEager::expr(@cx.expr_bool(@sp, @matches_cfg))
        }
        Err(@guar) => DummyResult::any(@sp, @guar),
    })
}

fn @parse_cfg(@cx: &ExtCtxt<'_>, span: Span, @tts: TokenStream) -> Result<CfgEntry, ErrorGuaranteed> {
    let mut @parser = @cx.new_parser_from_tts(@tts);
    if @parser.token == token::Eof {
        return Err(@cx.dcx().emit_err(diagnostics::RequiresCfgPattern { span }));
    }

    let @meta = MetaItemOrLitParser::parse_single(
        &mut @parser,
        ShouldEmit::ErrorsAndLints { recovery: Recovery::Allowed },
        AllowExprMetavar::Yes,
    )
    .map_err(|@diag| @diag.emit_err())?;
    let @cfg = AttributeParser::parse_single_args(
        @cx.sess,
        span,
        span,
        AttrStyle::Inner,
        AttrPath { segments: vec![sym::cfg].into_boxed_slice(), span },
        None,
        AttributeSafety::Normal,
        ParsedDescription::Macro,
        span,
        @cx.current_expansion.lint_node_id,

        AstTarget::None(Target::Crate),
        Some(@cx.ecfg.features),
        ShouldEmit::ErrorsAndLints { recovery: Recovery::Allowed },
        &@meta,
        parse_cfg_entry,
        &CFG_TEMPLATE,
    )
    .map_err(|@err| {

        @err.unwrap()
    })?;

    let _ = @parser.eat(exp!(Comma));

    if !@parser.eat(exp!(Eof)) {
        return Err(@cx.dcx().emit_err(diagnostics::OneCfgPattern { span }));
    }

    Ok(@cfg)
}`,a);
  const {expand_cfg,parse_cfg,cx,sp,tts,matches_cfg,guar,parser,meta,diag,err,cfg}=a;
  distinct([...Object.values(a),"span","attr","result","AstTarget","Target","AttrPath","MacEager","token","None","Some",
    "Ok","Err","exp","Recovery","ShouldEmit","AttrStyle","AllowExprMetavar","ParsedDescription","AttributeSafety",
    "sym","CFG_TEMPLATE","diagnostics","DummyResult","ExpandResult"]);
  const ctx=get(),spec=JSON.stringify(localModule(ctx.scope,"api"));
  provide(ctx);
  const comments=items.flatMap(i=>[...i.docs,...i.comments]);
  return [...header,...comments,`import {TokenStream, AttrStyle, token, AstTarget, Target, AttrPath, CfgEntry} from ${spec};
import {AllowExprMetavar, attr, AttributeSafety, CFG_TEMPLATE,
    ParsedDescription, ShouldEmit} from ${spec};
import {DummyResult, ExpandResult, ExtCtxt, MacEager, MacroExpanderResult} from ${spec};
import {exp, Recovery, ErrorGuaranteed, Span, sym, Result, Some, None, Err, Ok, diagnostics} from ${spec};

export function ${expand_cfg}(
    ${cx}: ExtCtxt,
    ${sp}: Span,
    ${tts}: TokenStream,
    attr: attr,
): MacroExpanderResult {
    ${sp} = ${cx}.with_def_site_ctxt(${sp});

    let result = ${parse_cfg}(${cx}, ${sp}, ${tts}, attr);
    if ("Err" in result) return ExpandResult.Ready(DummyResult.any(${sp}, result.Err));
    let ${cfg} = result.Ok;
    let ${matches_cfg} = attr.eval_config_entry(${cx}.sess, ${cfg}).as_bool();
    return ExpandResult.Ready(MacEager.expr(${cx}.expr_bool(${sp}, ${matches_cfg})));
}

function ${parse_cfg}(${cx}: ExtCtxt, span: Span, ${tts}: TokenStream, attr: attr): Result<CfgEntry, ErrorGuaranteed> {
    let ${parser} = ${cx}.new_parser_from_tts(${tts});
    if (${parser}.token.kind === token.Eof) {
        return Err(${cx}.dcx().emit_err(diagnostics.RequiresCfgPattern({ span })));
    }

    let ${meta} = attr.MetaItemOrLitParser.parse_single(
        ${parser},
        ShouldEmit.ErrorsAndLints({ recovery: Recovery.Allowed }),
        AllowExprMetavar.Yes,
    ).map_err(${diag} => ${diag}.emit_err());
    if ("Err" in ${meta}) return ${meta};
    let ${cfg} = attr.AttributeParser.parse_single_args(
        ${cx}.sess,
        span,
        span,
        AttrStyle.Inner,
        AttrPath({ segments: [sym.cfg], span }),
        None,
        AttributeSafety.Normal,
        ParsedDescription.Macro,
        span,
        ${cx}.current_expansion.lint_node_id,
        AstTarget.None(Target.Crate),
        Some(${cx}.ecfg.features),
        ShouldEmit.ErrorsAndLints({ recovery: Recovery.Allowed }),
        ${meta}.Ok,
        attr.parse_cfg_entry,
        CFG_TEMPLATE,
    ).map_err(${err} => ${err}.unwrap());
    if ("Err" in ${cfg}) return ${cfg};

    ${parser}.eat(exp.Comma);
    if (!${parser}.eat(exp.Eof)) {
        return Err(${cx}.dcx().emit_err(diagnostics.OneCfgPattern({ span })));
    }
    return Ok(${cfg}.Ok);
}`,...footer,""].join("\n");
}
