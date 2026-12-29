import type {RecordIndex} from "./record-index";
import type {Row} from "./item-syntax";
import {requireShape,shape} from "./record-repetitions";
import {sections,definition,distinct} from "./expansion-bridge";
import {attributeInputs} from "./cfg-expansion";
import {signature,variantTags} from "./lint-handler";
import {need} from "./traversal-model";
import {selectionBindings} from "./selection-bindings";

function inputs(ctx:RecordIndex,lint:string){
  const s=ctx.scope,attrs=attributeInputs(s);
  const parser=definition(s,"Parser","struct","rustc_parse::parser");
  const rhs=parser.child("cfg_select");
  need(rhs&&ctx.load(rhs)?.includes("public parse_cfg_select_branch_rhs()"),"token-tree parser");
  signature(parser,"pub fn expect(&mut self, exp: ExpTokenPair) -> PResult<'a, Recovered>");
  signature(parser,"pub fn eat_keyword(&mut self, exp: ExpKeywordPair) -> bool");
  signature(parser.child("attr"),"pub fn recover_from_outer_attributes(&mut self, target:&str) -> PResult<'a, ()>");
  definition(s,"Recovery","enum",parser.id);
  signature(parser,"pub enum Recovery{Allowed,Forbidden,}");
  need(s.macro(["exp"])?.owner.id===parser.id+"::token_type"&&
    s.expand(["exp"],["Underscore"])?.join("")==="exp!(@kw,Underscore,KwUnderscore)"&&
    s.expand(["exp"],["FatArrow"])?.join("")==="exp!(@tok,FatArrow)","parser token pairs");
  const token=definition(s,"Token","struct","rustc_ast::token");
  definition(s,"token::Token","struct",token.id);
  signature(token,"pub use TokenKind::*;");
  signature(token,`#[derive(Clone,Copy,PartialEq,Eq,Hash,Encodable,Decodable,Debug,StableHash)]
    pub struct Token{pub kind:TokenKind,pub span:Span,}`);
  definition(s,"TokenStream","struct","rustc_ast::tokenstream");
  definition(s,"NodeId","struct","rustc_ast::node_id");
  signature(definition(s,"AttrStyle","enum","rustc_ast::ast"),"pub enum AttrStyle{Outer,Inner,}");
  definition(s,"Span","struct","rustc_span::span_encoding");
  definition(s,"Symbol","struct","rustc_span::symbol");
  definition(s,"Features","struct","rustc_feature::unstable");
  definition(s,"Diagnostic","trait","rustc_errors::diagnostic");
  definition(s,"Session","struct","rustc_session::session");
  const psess=definition(s,"rustc_session::parse::ParseSess","struct","rustc_session::parse");
  signature(psess,`pub fn dyn_buffer_lint<
    F:for<'a> FnOnce(DiagCtxtHandle<'a>,Level)->Diag<'a>+DynSync+DynSend+'static,>(
    &self,lint:&'static Lint,span:impl Into<MultiSpan>,node_id:NodeId,callback:F,)`);
  const name=s.find(["sym","cfg_select"]),map=s.find(["FxHashMap"]);
  need(name?.owner.id==="rustc_span::symbol::sym_generated"&&name.symbolValue==="cfg_select","selection symbol");
  need(map?.external==="rustc_hash::FxHashMap"||map?.name==="FxHashMap"&&map.owner.id==="rustc_hash"&&map.kind==="type","predicate table");
  need(["Some","None","Option","Ok","Err","Result","Vec","vec"].every(t=>s.prelude(t))&&!s.macro(["vec"]),"selection prelude");
  const tree=definition(s,"CfgEntry","enum","rustc_ast::attr::data_structures");
  const loaded=ctx.load(tree);
  need(loaded?.includes("export class CfgEntry extends Variant<")&&
    ["All","Any","Bool","Not","NameValue","Version"].every(n=>loaded.includes(n+":")),"configuration tree");
  signature(definition(s,"AttrErrorGuaranteed","struct","rustc_attr_ir::diagnostic"),"pub fn unwrap(self)->ErrorGuaranteed");
  definition(s,"EvalConfigResult","enum",attrs.cfg.id);
  signature(attrs.cfg,"pub enum EvalConfigResult{True,False{reason:CfgEntry},}");
  const template=definition(s,"AttributeTemplate","struct","rustc_attr_parsing::template");
  signature(template,`#[derive(Clone, Copy, Default)]
    pub struct AttributeTemplate{pub word:bool,pub list:Option<&'static[&'static str]>,pub one_of:&'static[Symbol],
    pub name_value_str:Option<&'static[&'static str]>,pub docs:Option<&'static str>,}`);
  const builtin=definition(s,lint,"static","rustc_lint_defs::builtin");
  need(ctx.load(builtin)?.includes(`export const ${lint} = new Lint("${lint}",`),"lint declaration");
  const diagnostic=(id:string,wild:boolean)=>{
    const d=definition(s,"diagnostics::"+id,"struct","rustc_attr_parsing::diagnostics");
    const values=d.source().items.get(id)?.row.filter(t=>t.startsWith('"'));
    need(values&&values.length===(wild?3:2)&&values.every(t=>/^"[^"\\{}]*"$/.test(t)),"predicate diagnostic");
    signature(d,`#[derive(Diagnostic)]#[diag(${values[0]})]pub(crate)struct ${id}{
      #[label(${values[1]})]pub span:Span,
      ${wild?"#[label("+values[2]+")]pub wildcard_span:Span,":""}}`);
    return values;
  };
  const basic=diagnostic("UnreachableCfgSelectPredicate",false);
  const wildcard=diagnostic("UnreachableCfgSelectPredicateWildcard",true);
  const {target,parsed,safety,emit,meta}=attrs;
  const enums=[variantTags(target,"Target"),variantTags(target,"AstTarget","AstKind"),
    variantTags(safety,"AttributeSafety"),variantTags(parsed,"ParsedDescription"),
    variantTags(emit,"ShouldEmit","Emission"),variantTags(meta,"AllowExprMetavar")].join("\n");
  return {enums,basic,wildcard,tree:ctx.relative(tree),tags:ctx.relative(tree,"api"),
    parser:ctx.relative(rhs),builtin:ctx.relative(builtin),source:ctx.relative(s)};
}


// Parser, two nested data types, a consuming iterator and a second
// pass over the same cursor after early exit. Match every statement
// before specializing the collection adapters and tuple destructuring.
export function selectParser(input:Row,get:(()=>RecordIndex)|undefined){
  if(!get||!["parse_cfg_select_branch_rhs","parse_single_args","dyn_buffer_lint"].every(k=>input.includes(k)))return;
  const {items,imports,header,footer}=sections(input);
  if(items.length!==6||!shape(imports,`use rustc_ast::token::Token;
use rustc_ast::tokenstream::TokenStream;
use rustc_ast::{AttrStyle, NodeId, token};
use rustc_attr_ir::target::{AstTarget, Target};
use rustc_attr_ir::{AttrErrorGuaranteed, AttrPath, CfgEntry};
use rustc_data_structures::fx::FxHashMap;
use rustc_errors::Diagnostic;
use rustc_feature::Features;
use rustc_lint_defs::builtin::UNREACHABLE_CFG_SELECT_PREDICATES;
use rustc_parse::exp;
use rustc_parse::parser::{Parser, Recovery};
use rustc_session::Session;
use rustc_span::{Span, Symbol, sym};
use crate::attributes::AttributeSafety;
use crate::parser::{AllowExprMetavar, MetaItemOrLitParser};
use crate::{
    AttributeParser, AttributeTemplate, EvalConfigResult, ParsedDescription, ShouldEmit,
    diagnostics, parse_cfg_entry,
};`))return;
  const a:Record<string,string>=Object.create(null);
  requireShape(items.flatMap(i=>i.body),`#[derive(Clone)]
pub enum @CfgSelectPredicate {
    Cfg(CfgEntry),
    Wildcard(Token),
}
impl @CfgSelectPredicate {
    fn span(&self) -> Span {
        match self {
            @CfgSelectPredicate::Cfg(cfg_entry) => cfg_entry.span(),
            @CfgSelectPredicate::Wildcard(token) => token.span,
        }
    }
}
#[derive(Default)]
pub struct @CfgSelectBranches {
    pub @reachable: Vec<(CfgEntry, TokenStream, Span)>,
    pub @wildcard: Option<(Token, TokenStream, Span)>,

    pub @unreachable: Vec<(@CfgSelectPredicate, TokenStream, Span)>,
}
impl @CfgSelectBranches {

    pub fn @pop_first_match<F>(&mut self, @predicate: F) -> Option<(CfgEntry, TokenStream, Span)>
    where
        F: Fn(&CfgEntry) -> EvalConfigResult,
    {
        for (@index, (cfg, _, _)) in self.@reachable.iter_mut().enumerate() {
            match @predicate(cfg) {
                EvalConfigResult::True => {
                    return Some(self.@reachable.remove(@index));
                }
                EvalConfigResult::False { reason } => {
                    *cfg = reason;
                }
            }
        }
        self.@wildcard.take().map(|(_, @tts, span)| (CfgEntry::Bool(true, span), @tts, span))
    }

    pub fn @into_iter_tts(self) -> impl Iterator<Item = (CfgEntry, TokenStream, Span)> {
        let @it1 = self.@reachable.into_iter();
        let @it2 =
            self.@wildcard.into_iter().map(|(_, @tts, span)| (CfgEntry::Bool(true, span), @tts, span));
        let @it3 = self
            .@unreachable
            .into_iter()
            .map(|(_, @tts, span)| (CfgEntry::Bool(false, span), @tts, span));
        @it1.chain(@it2).chain(@it3)
    }
}
pub fn @parse_cfg_select(
    @p: &mut Parser<'_>,
    @sess: &Session,
    @features: Option<&Features>,
    @lint_node_id: NodeId,
) -> Result<@CfgSelectBranches, AttrErrorGuaranteed> {
    let mut @branches = @CfgSelectBranches::default();
    while @p.token != token::Eof {
        @p.recover_from_outer_attributes("\`cfg_select\` branches").map_err(|e| e.emit_err())?;
        if @p.eat_keyword(exp!(Underscore)) {
            let @underscore = @p.prev_token;
            @p.expect(exp!(FatArrow)).map_err(|e| e.emit_err())?;
            let @tts = @p.parse_cfg_select_branch_rhs().map_err(|e| e.emit_err())?;
            let span = @underscore.span.to(@p.token.span);
            match @branches.@wildcard {
                None => @branches.@wildcard = Some((@underscore, @tts, span)),
                Some(_) => {
                    @branches.@unreachable.push((@CfgSelectPredicate::Wildcard(@underscore), @tts, span))
                }
            }
        } else {
            let meta = MetaItemOrLitParser::parse_single(
                @p,
                ShouldEmit::ErrorsAndLints { recovery: Recovery::Allowed },
                AllowExprMetavar::Yes,
            )
            .map_err(|diag| diag.emit_err())?;
            let @cfg_span = meta.span();
            let cfg = AttributeParser::parse_single_args(
                @sess,
                @cfg_span,
                @cfg_span,
                AttrStyle::Inner,
                AttrPath { segments: vec![sym::cfg_select].into_boxed_slice(), span: @cfg_span },
                None,
                AttributeSafety::Normal,
                ParsedDescription::Macro,
                @cfg_span,
                @lint_node_id,
                AstTarget::None(Target::Crate),
                @features,
                ShouldEmit::ErrorsAndLints { recovery: Recovery::Allowed },
                &meta,
                parse_cfg_entry,
                &AttributeTemplate::default(),
            )?;
            @p.expect(exp!(FatArrow)).map_err(|e| e.emit_err())?;
            let @tts = @p.parse_cfg_select_branch_rhs().map_err(|e| e.emit_err())?;
            let span = @cfg_span.to(@p.token.span);
            match @branches.@wildcard {
                None => @branches.@reachable.push((cfg, @tts, span)),
                Some(_) => @branches.@unreachable.push((@CfgSelectPredicate::Cfg(cfg), @tts, span)),
            }
        }
    }
    let @it = @branches
        .@reachable
        .iter()
        .map(|(@entry, _, _)| @CfgSelectPredicate::Cfg(@entry.clone()))
        .chain(@branches.@wildcard.as_ref().map(|(t, _, _)| @CfgSelectPredicate::Wildcard(*t)))
        .chain(@branches.@unreachable.iter().map(|(@entry, _, _)| @CfgSelectPredicate::clone(@entry)));
    @lint_unreachable(@p, @it, @lint_node_id);
    Ok(@branches)
}
fn @lint_unreachable(
    @p: &mut Parser<'_>,
    @predicates: impl Iterator<Item = @CfgSelectPredicate>,
    @lint_node_id: NodeId,
) {
    let mut @known = FxHashMap::<Symbol, bool>::default();
    let mut wildcard_span = None;
    let mut @it = @predicates;
    let @branch_is_unreachable = |@predicate: @CfgSelectPredicate, wildcard_span| {
        let span = @predicate.span();
        @p.psess.dyn_buffer_lint(
            UNREACHABLE_CFG_SELECT_PREDICATES,
            span,
            @lint_node_id,
            move |dcx, level| match wildcard_span {
                Some(wildcard_span) => {
                    diagnostics::UnreachableCfgSelectPredicateWildcard { span, wildcard_span }
                        .into_diag(dcx, level)
                }
                None => diagnostics::UnreachableCfgSelectPredicate { span }.into_diag(dcx, level),
            },
        );
    };
    for @predicate in &mut @it {
        let @CfgSelectPredicate::Cfg(ref cfg_entry) = @predicate else {
            wildcard_span = Some(@predicate.span());
            break;
        };
        match cfg_entry {
            CfgEntry::Bool(true, _) => {
                wildcard_span = Some(@predicate.span());
                break;
            }
            CfgEntry::Bool(false, _) => continue,
            CfgEntry::NameValue { name, value, .. } => match value {
                None => {
                    let @current = @known.insert(*name, false);
                    match @current {
                        None => continue,
                        Some(false) => {
                            @branch_is_unreachable(@predicate, None);
                            break;
                        }
                        Some(true) => {
                            break;
                        }
                    }
                }
                Some(_) => {
                }
            },
            CfgEntry::Not(@inner, _) => match &**@inner {
                CfgEntry::NameValue { name, value: None, .. } => {
                    let @current = @known.insert(*name, true);
                    match @current {
                        None => continue,
                        Some(true) => {
                            @branch_is_unreachable(@predicate, None);
                            break;
                        }
                        Some(false) => {
                            break;
                        }
                    }
                }
                _ => {
                }
            },
            CfgEntry::All(_, _) | CfgEntry::Any(_, _) => {
            }
            CfgEntry::Version(..) => {  }
        }
    }
    for @predicate in @it {
        @branch_is_unreachable(@predicate, wildcard_span)
    }
}`,a);
  distinct([...Object.values(a),"self","cfg","cfg_entry","token","meta","name","value","span","result",
    "constructor","prototype","then","t","dcx","level","diag","wildcard_span","err","e","emit","match","row","dead","wild",
    "CfgEntry","EvalConfigResult","Slot","Vec","Tail","Parser","Cursor","Option","Some","None","Ok","Err",
    "UNREACHABLE_CFG_SELECT_PREDICATES","Tags","exp","sym","Span","FxHashMap","diagnostics"]);
  const ctx=get(),s=ctx.scope,api=ctx.relative(s,"api");
  const deps=inputs(ctx,"UNREACHABLE_CFG_SELECT_PREDICATES");
  ctx.provide(s,"api",selectionBindings(a.CfgSelectPredicate,deps));
  const reserved=new Set(imports);
  need(Object.values(a).every(n=>!reserved.has(n)&&!["new","constructor","toString","__proto__"].includes(n)),"shadowed selection symbol");
  const tokens=a.tts==="tts"?"tts":"tts:"+a.tts;
  const docs=(i:number)=>[...items[i].docs,...items[i].comments].join("\n");
  return [...header,`import {Token,Slot,Tags,TokenStream,AttrStyle,NodeId,token,AstTarget,Target,AttrErrorGuaranteed,AttrPath,CfgEntry,FxHashMap,Diagnostic,Features,emit} from "${api}"
import {UNREACHABLE_CFG_SELECT_PREDICATES,exp,Parser,Recovery,Session,Span,Symbol,sym} from "${api}"
import {AttributeSafety,AllowExprMetavar,AttributeTemplate,EvalConfigResult,ParsedDescription,ShouldEmit,diagnostics} from "${api}"
import {Option,Some,None,Result,Ok,Err,Predicate,match,row,wild,dead,Branch,Vec,Cursor,Iterator,bool,Tail} from "${api}"
${docs(0)}
export class ${a.CfgSelectPredicate} extends Predicate<{
    Cfg:[CfgEntry],
    Wildcard:[Token],
}> {
${docs(1)}
    span():Span{
        let self=this
        return match(self,{
            Cfg:cfg_entry=>cfg_entry.span(),
            Wildcard:token=>token.span,
        })
    }
}
${docs(2)}
export class ${a.CfgSelectBranches}{
 public ${a.reachable}:Vec<Branch<[CfgEntry,TokenStream,Span]>>=new Vec()
 public ${a.wildcard}:Slot<Branch<[Token,TokenStream,Span]>>=Slot.new()
 public ${a.unreachable}:Tail<Branch<[${a.CfgSelectPredicate},TokenStream,Span]>>=new Tail()
${docs(3)}
 public ${a.pop_first_match}<F extends (cfg:CfgEntry)=>EvalConfigResult>(${a.predicate}:F):Option<Branch<[CfgEntry,TokenStream,Span]>>{
    let self=this
    for(let [${a.index},${a.entry}] of self.${a.reachable}.iter_mut().entries()){
        let result=${a.predicate}(${a.entry}.cfg)
        switch(result.tag){
        case EvalConfigResult.True:return Some(self.${a.reachable}.remove(${a.index}))
        case EvalConfigResult.False:${a.entry}.cfg=result.reason!
        }
    }
    return self.${a.wildcard}.take().map(({${tokens},span})=>row(CfgEntry.Bool(true,span),${a.tts},span))
 }
 public ${a.into_iter_tts}():Iterator<Branch<[CfgEntry,TokenStream,Span]>>{
    let self=this
    let ${a.it1}=self.${a.reachable}.into_iter()
    let ${a.it2}=self.${a.wildcard}.into_iter().map(({${tokens},span})=>row(CfgEntry.Bool(true,span),${a.tts},span))
    let ${a.it3}=self.${a.unreachable}.into_iter().map(({${tokens},span})=>row(CfgEntry.Bool(false,span),${a.tts},span))
    return ${a.it1}.chain(${a.it2}).chain(${a.it3})
 }
}
${docs(4)}
export function ${a.parse_cfg_select}(
 ${a.p}:Parser, ${a.sess}:Session, ${a.features}:Option<Features>, ${a.lint_node_id}:NodeId,
):Result<${a.CfgSelectBranches},AttrErrorGuaranteed>{
 let ${a.branches}=new ${a.CfgSelectBranches}()
 try{
 while(${a.p}.token.kind!==token.Eof){
    ${a.p}.recover_from_outer_attributes("\`cfg_select\` branches")
    if(${a.p}.eat_keyword(exp.Underscore)){
        let ${a.underscore}=${a.p}.prev_token
        ${a.p}.expect(exp.FatArrow)
        let ${a.tts}=${a.p}.parse_cfg_select_branch_rhs()
        let span=Span.to(${a.underscore}.span,${a.p}.token.span)
        if(${a.branches}.${a.wildcard}.is_none()){
            ${a.branches}.${a.wildcard}.insert(wild(${a.underscore},${a.tts},span))
        }else{
            ${a.branches}.${a.unreachable}.push(dead(${a.CfgSelectPredicate}.Wildcard(${a.underscore}),${a.tts},span))
        }
    }else{
        let meta=${a.p}.attr.MetaItemOrLitParser.parse_single(
            ${a.p},ShouldEmit.ErrorsAndLints({recovery:Recovery.Allowed}),AllowExprMetavar.Yes,
        ).map_err(diag=>diag.emit_err())
        if("Err" in meta)return Err(meta.Err)
        let ${a.cfg_span}=meta.Ok.span()
        let cfg=${a.p}.attr.AttributeParser.parse_single_args(
            ${a.sess},${a.cfg_span},${a.cfg_span},AttrStyle.Inner,
            AttrPath({segments:[sym.cfg_select],span:${a.cfg_span}}),
            None,AttributeSafety.Normal,ParsedDescription.Macro,${a.cfg_span},${a.lint_node_id},
            AstTarget.None(Target.Crate),${a.features},
            ShouldEmit.ErrorsAndLints({recovery:Recovery.Allowed}),
            meta.Ok,${a.p}.attr.parse_cfg_entry,AttributeTemplate.default(),
        )
        if("Err" in cfg)return Err(cfg.Err)
        ${a.p}.expect(exp.FatArrow)
        let ${a.tts}=${a.p}.parse_cfg_select_branch_rhs()
        let span=Span.to(${a.cfg_span},${a.p}.token.span)
        if(${a.branches}.${a.wildcard}.is_none()){
            ${a.branches}.${a.reachable}.push(row(cfg.Ok,${a.tts},span))
        }else{
            ${a.branches}.${a.unreachable}.push(dead(${a.CfgSelectPredicate}.Cfg(cfg.Ok),${a.tts},span))
        }
    }
 }
 }catch(e){return Err(emit(${a.p},e))}
 let ${a.it}=${a.branches}.${a.reachable}.iter().map(({cfg:${a.entry}})=>${a.CfgSelectPredicate}.Cfg(${a.entry}.clone()))
    .chain(${a.branches}.${a.wildcard}.as_ref().map(({cfg:t})=>${a.CfgSelectPredicate}.Wildcard(t)))
    .chain(${a.branches}.${a.unreachable}.iter().map(({cfg:${a.entry}})=>${a.CfgSelectPredicate}.clone(${a.entry})))
 ${a.lint_unreachable}(${a.p},${a.it},${a.lint_node_id})
 return Ok(${a.branches})
}
${docs(5)}
function ${a.lint_unreachable}(${a.p}:Parser,${a.predicates}:Cursor<${a.CfgSelectPredicate}>,${a.lint_node_id}:NodeId){
 let ${a.known}=FxHashMap.default<Symbol,bool>()
 let wildcard_span:Option<Span>=None
 let ${a.it}=${a.predicates}
 let ${a.branch_is_unreachable}=(${a.predicate}:${a.CfgSelectPredicate},wildcard_span:Option<Span>)=>{
    let span=${a.predicate}.span()
    ${a.p}.lint_session.dyn_buffer_lint(UNREACHABLE_CFG_SELECT_PREDICATES,span,${a.lint_node_id},
       (dcx,level)=>wildcard_span?
         diagnostics.UnreachableCfgSelectPredicateWildcard({span,wildcard_span}).into_diag(dcx,level):
         diagnostics.UnreachableCfgSelectPredicate({span}).into_diag(dcx,level))
 }
 for(let ${a.predicate} of ${a.it}){
    let cfg_entry=${a.predicate}.cfg_entry?.data
    if(!cfg_entry){
        wildcard_span=Some(${a.predicate}.span())
        break
    }
    const CfgEntry=Tags
    switch(cfg_entry.tag){
        case CfgEntry.Bool:
            if(cfg_entry.Bool){
                wildcard_span=Some(${a.predicate}.span())
                break
            }
            continue
        case CfgEntry.NameValue:{
            let {name,value}=cfg_entry.NameValue
            if(value===None){
                let ${a.current}=${a.known}.insert(name,false)
                switch(${a.current}){
                    case None:continue
                    case false:${a.branch_is_unreachable}(${a.predicate},None);break
                    case true:break
                }
                break
            }
            continue
        }
        case CfgEntry.Not:{
            let ${a.inner}=cfg_entry.Not.data
            if(${a.inner}.tag===CfgEntry.NameValue&&${a.inner}.NameValue.value===None){
                let ${a.current}=${a.known}.insert(${a.inner}.NameValue.name,true)
                switch(${a.current}){
                    case None:continue
                    case true:${a.branch_is_unreachable}(${a.predicate},None);break
                    case false:break
                }
                break
            }
            continue
        }
        case CfgEntry.All:case CfgEntry.Any:case CfgEntry.Version:continue
    }
    break
 }
 for(let ${a.predicate} of ${a.it}){
    ${a.branch_is_unreachable}(${a.predicate},wildcard_span)
 }
}`,...footer,""].join("\n");
}
