// The parser recognizes keywords with Token's actual predicates. Recover
// punctuation and payload formatting from the selected PrintState and
// IdentPrinter definitions so a token can't carry arbitrary display text.
import {bind} from "./choice-head";
import {definition} from "./expansion-bridge";
import {item,matchArms} from "./fragment";
import {signature,variantTags} from "./lint-handler";
import {punctuation} from "./punctuation";
import type {RecordIndex,RecordScope} from "./record-index";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";

const q=JSON.stringify;
function input(ctx:RecordIndex,path:string){
  const parts=path.split("::");
  return "import("+q(ctx.typeImport(ctx.scope,parts,true))+")."+parts.at(-1);
}
function printer(ctx:RecordIndex,owner:RecordScope){
  const sym=definition(owner,"IdentPrinter","struct","rustc_span::symbol");
  signature(sym,'DollarCrate:"$crate",');
  signature(sym,"pub struct Ident{pub name:Symbol,pub span:Span,}");
  const declarations=`pub enum IdentPrintMode { Normal, RawIdent, ForcedKeywordIdent, RawLifetime, }
    pub struct IdentPrinter {symbol:Symbol,mode:IdentPrintMode,convert_dollar_crate:Option<Span>,}`;
  const create="pub fn new(symbol:Symbol,mode:IdentPrintMode,convert_dollar_crate:Option<Span>,)->IdentPrinter{IdentPrinter{symbol,mode,convert_dollar_crate}}";
  const forAst="pub fn for_ast_ident(ident:Ident,mode:IdentPrintMode)->IdentPrinter{IdentPrinter::new(ident.name,mode,Some(ident.span))}";
  const display=`fn fmt(&self,f:&mut fmt::Formatter<'_>)->fmt::Result {
      let s=match self.mode {
        IdentPrintMode::Normal if self.symbol==kw::DollarCrate && let Some(span)=self.convert_dollar_crate=>{
          let converted=span.ctxt().dollar_crate_name();
          if !converted.is_path_segment_keyword(){f.write_str("::")?;}
          converted
        }
        IdentPrintMode::Normal=>self.symbol,
        IdentPrintMode::RawIdent=>{f.write_str("r#")?; self.symbol}
        IdentPrintMode::ForcedKeywordIdent=>{f.write_str("k#")?; self.symbol}
        IdentPrintMode::RawLifetime=>{
          f.write_str("'r#")?;
          let s=self.symbol.as_str().strip_prefix("'").expect("only lifetime idents should be passed with RawLifetime mode");
          Symbol::intern(s)
        }
      };s.fmt(f)
    }`;
  const source=declarations+"impl IdentPrinter{"+create+forAst+"}impl fmt::Display for IdentPrinter{"+display+"}";
  signature(sym,source);
  signature(sym,"impl fmt::Display for Symbol{fn fmt(&self,f:&mut fmt::Formatter<'_>)->fmt::Result{fmt::Display::fmt(self.as_str(),f)}}");
  signature(sym,`pub fn as_str(&self)->&str{
    with_session_globals(|session_globals|unsafe{
      std::mem::transmute::<&str,&str>(session_globals.symbol_interner.get_str(*self))
    })}`);
  signature(sym,"pub fn is_path_segment_keyword(self)->bool");
  signature(sym.parent?.()?.child("hygiene"),"pub(crate) fn dollar_crate_name(self)->Symbol");
  // Run the crate-private hygiene query only in the symbol provider.
  const local=ctx.inputs(sym,`export type Symbol = ${input(ctx,"rustc_span::Symbol")} & { as_str(): string };
export type Span = ${input(ctx,"rustc_span::Span")} & {
    ctxt(): { dollar_crate_name(): Symbol & { is_path_segment_keyword(): boolean } };
};
export type Ident = ${input(ctx,"rustc_span::Ident")} & { readonly name: Symbol; readonly span: Span };
`);
  const ctor=`static new(symbol: Symbol, mode: IdentPrintMode, convert_dollar_crate: Option<Span>): IdentPrinter {
        return new IdentPrinter(symbol, mode, convert_dollar_crate);
    }`;
  const ast=`static for_ast_ident(ident: Ident, mode: IdentPrintMode): IdentPrinter {
        return IdentPrinter.new(ident.name,mode,Some(ident.span));
    }`;
  const fmt=`fmt(f: fmt.Formatter): fmt.Result {
        const self = this; let s:Symbol, r;
        switch (self.mode) {
            case IdentPrintMode.Normal:
                let span;
                if (self.symbol.as_str() === "$crate" && (span = self.convert_dollar_crate)) {
                    let converted = span.ctxt().dollar_crate_name();
                    if (!converted.is_path_segment_keyword()) {
                        if (!(r = f.write_str("::")).ok) return r;
                    }
                    s = converted;
                } else s = self.symbol;
                break;
            case IdentPrintMode.RawIdent:
                if (!(r = f.write_str("r#")).ok) return r;
                s = self.symbol; break;
            case IdentPrintMode.ForcedKeywordIdent:
                if (!(r = f.write_str("k#")).ok) return r;
                s = self.symbol; break;
            case IdentPrintMode.RawLifetime: {
                if (!(r = f.write_str("'r#")).ok) return r;
                let s = as_str(self.symbol.as_str()).strip_prefix_expect("'",
                    "only lifetime idents should be passed with RawLifetime mode");
                return f.write_str(s);
            }
        }
        return f.write_str(s.as_str());
    }`;
  checkSimilarity(sym.id+"::IdentPrinter::new",create,ctor);
  checkSimilarity(sym.id+"::IdentPrinter::for_ast_ident",forAst,ast);
  checkSimilarity(sym.id+"::IdentPrinter::fmt",display,fmt);
  const code=`import type {Span, Symbol, Ident} from ${q(local)};
import { Option, Some, as_str, fmt, ToString } from "@rc2ts/compat";
export enum IdentPrintMode {
    Normal,
    RawIdent,
    ForcedKeywordIdent,
    RawLifetime,
}
export class IdentPrinter extends ToString {
    private constructor(private symbol: Symbol, private mode: IdentPrintMode, private convert_dollar_crate: Option<Span>) { super(); }
    ${ctor}
    ${ast}
    ${fmt}
}
`;
  checkSimilarity(sym.id+"::IdentPrinter",source,code);
  return ctx.provide(sym,"printer",code);
}
function printMethods(state:RecordScope,pretty:RecordScope){
  const print=item(state.source().tokens,"trait","PrintState");
  const method=item(print.body,"fn","token_kind_to_string_ext");
  const projection=bind(method.body,"match *tok { @@@arms }");
  need(projection,"invalid token printer");
  // The shared punctuation projection checks every unit arm. Check the
  // remaining payload arms independently, including invisible delimiters.
  const payload=matchArms(projection.arms).filter(a=>a.pattern.includes("(")).flatMap(a=>a.tokens);
  need(bind(payload,`tk::OpenInvisible(_)|tk::CloseInvisible(_)=>"".into(),
    tk::Literal(lit)=>lit.to_string().into(),
    tk::Ident(name,kind)=>{IdentPrinter::new(name,kind.to_print_mode_ident(),convert_dollar_crate).to_string().into()}
    tk::NtIdent(ident,kind)=>{IdentPrinter::for_ast_ident(ident,kind.to_print_mode_ident()).to_string().into()}
    tk::Lifetime(name,kind)|tk::NtLifetime(Ident{name,..},kind)=>{
      IdentPrinter::new(name,kind.to_print_mode_lifetime(),None).to_string().into()
    }
    tk::DocComment(comment_kind,attr_style,data)=>{
      doc_comment_to_string(tk::DocFragmentKind::Sugared(comment_kind),attr_style,data).into()
    }`),"invalid token payload arm");
  const fragment=method.head.join(" ")+"{ match *tok {"+payload.join(" ")+"} }";
  const kind=`static token_kind_to_string_ext(tok: TokenKind, convert_dollar_crate: Option<IdentSpan>): Cow<str> {
        return match<string>(tok, {
            OpenInvisible: () => "",
            CloseInvisible: () => "",
            Literal: lit => lit.to_string(),
            Ident: (name,kind) => IdentPrinter.new(name,to_print_mode_ident(kind),convert_dollar_crate).to_string(),
            NtIdent: (ident,kind) => IdentPrinter.for_ast_ident(ident,to_print_mode_ident(kind)).to_string(),
            Lifetime: (name,kind) => IdentPrinter.new(name,to_print_mode_lifetime(kind),None).to_string(),
            DocComment: (comment_kind,attr_style,data) =>
                doc_comment_to_string(new Sugared(comment_kind),attr_style,data),
            fixed: kind => globalThis.String(token_kind_to_string(kind)),
        });
    }`;
  const direct=`static token_to_string(token: Token): Cow<str> {
        return this.token_to_string_ext(token, false);
    }`;
  const ext=`static token_to_string_ext(token: Token, convert_dollar_crate: boolean): Cow<str> {
        let convert_dollar_crate_span = then_some(convert_dollar_crate, token.span);
        return this.token_kind_to_string_ext(token.kind, convert_dollar_crate_span);
    }`;
  const entry=`export function token_to_string(token: Token): Cow<str> {
    return State.token_to_string(token);
}`;
  const score=(name:string,ts:string)=>checkSimilarity(state.id+"::"+name,
    item(print.body,"fn",name).tokens.join(" "),ts);
  checkSimilarity(state.id+"::token_kind_to_string_ext (payloads)",fragment,kind);
  score("token_to_string",direct);
  score("token_to_string_ext",ext);
  checkSimilarity(pretty.id+"::token_to_string",item(pretty.source().tokens,"fn","token_to_string").tokens.join(" "),entry);
  return `class State {
    ${kind}
    ${direct}
    ${ext}
}
${entry}`;
}
function docComment(state:RecordScope){
  const fn=item(state.source().tokens,"fn","doc_comment_to_string");
  need(bind(fn.tokens,`pub fn doc_comment_to_string(fragment_kind:tk::DocFragmentKind,attr_style:ast::AttrStyle,data:Symbol,)->String{
    match fragment_kind{
      tk::DocFragmentKind::Sugared(comment_kind)=>match(comment_kind,attr_style){
        (tk::CommentKind::Line,ast::AttrStyle::Outer)=>format!("///{data}"),
        (tk::CommentKind::Line,ast::AttrStyle::Inner)=>format!("//!{data}"),
        (tk::CommentKind::Block,ast::AttrStyle::Outer)=>format!("/**{data}*/"),
        (tk::CommentKind::Block,ast::AttrStyle::Inner)=>format!("/*!{data}*/"),
      },
      tk::DocFragmentKind::Raw(_)=>{format!("#{}[doc = {:?}]",if attr_style==ast::AttrStyle::Inner{"!"}else{""},data.to_string(),)}
    }
  }`),"invalid doc comment display");
  const code=`export function doc_comment_to_string(fragment_kind: DocFragmentKindValue, attr_style: AttrStyle, data: Symbol): string {
    if (fragment_kind instanceof Sugared) {
        let comment_kind = fragment_kind.comment, text=data.to_string();
        return match_pair([comment_kind,attr_style],[
            [tk.CommentKind.Line,ast.AttrStyle.Outer,format("///{}",text)],
            [tk.CommentKind.Line,ast.AttrStyle.Inner,format("//!{}",text)],
            [tk.CommentKind.Block,ast.AttrStyle.Outer,format("/**{}*/",text)],
            [tk.CommentKind.Block,ast.AttrStyle.Inner,format("/*!{}*/",text)],
        ])!;
    }
    return format("#{}[doc = {:?}]",attr_style === ast.AttrStyle.Inner ? "!" : "",data.to_string());
}`;
  checkSimilarity(state.id+"::doc_comment_to_string",fn.tokens.join(" "),code);
  return code;
}
function identModes(tk:RecordScope){
  const impl=item(tk.source().tokens,"impl","IdentKind");
  const method=(name:string,raw:string,last:string)=>{
    const code=`function ${name}(self: IdentKind): IdentPrintMode {
    switch (self) {
        case IdentKind.Normal: return IdentPrintMode.Normal;
        case IdentKind.Raw: return IdentPrintMode.${raw};
        case IdentKind.ForcedKeyword: ${last};
    }
}`;
    checkSimilarity(tk.id+"::IdentKind::"+name,item(impl.body,"fn",name).tokens.join(" "),code);
    return code;
  };
  return [method("to_print_mode_ident","RawIdent","return IdentPrintMode.ForcedKeywordIdent"),
    method("to_print_mode_lifetime","RawLifetime",'throw Error("unreachable!")')];
}
export function parserInputs(ctx:RecordIndex){
  const s=ctx.scope,tk=definition(s,"Token","struct","rustc_ast::token");
  definition(s,"InvisibleOrigin","enum",tk.id);
  definition(s,"MetaVarKind","enum",tk.id);
  definition(s,"token::TokenKind","enum",tk.id);
  for(const v of ["DocComment","OpenInvisible"]){
    const r=s.variant(["token",v]);
    need(r?.owner===tk&&r.name==="TokenKind"&&r.variant===v,"wrong token variant "+v);
  }
  signature(tk,"pub struct Token{pub kind:TokenKind,pub span:Span,}");
  signature(tk,"pub enum InvisibleOrigin{MetaVar(MetaVarKind),ProcMacro,}");
  signature(tk,"#[derive(Debug,Copy,Clone,PartialEq,Eq,Encodable,Decodable,Hash,StableHash)]pub enum MetaVarKind");
  signature(tk,"OpenInvisible(InvisibleOrigin),CloseInvisible(InvisibleOrigin),Literal(Lit),Ident(Symbol,IdentKind),NtIdent(sp::Ident,IdentKind),Lifetime(Symbol,IdentKind),NtLifetime(sp::Ident,IdentKind),DocComment(CommentKind,ast::AttrStyle,Symbol),Eof,");
  signature(tk,"impl fmt::Display for Lit{fn fmt(&self,f:&mut fmt::Formatter<'_>)->fmt::Result");
  for(const name of ["special","used_keyword","unused_keyword"]){
    signature(tk,"pub fn is_"+(name==="special"?"special_ident":name)+
      "(&self)->bool{self.non_raw_ident().is_some_and(sp::Ident::is_"+name+")}");
  }
  signature(tk,`impl IdentKind{
    pub fn to_print_mode_ident(self)->IdentPrintMode{match self{
        IdentKind::Normal=>IdentPrintMode::Normal,IdentKind::Raw=>IdentPrintMode::RawIdent,
        IdentKind::ForcedKeyword=>IdentPrintMode::ForcedKeywordIdent,
    }}
    pub fn to_print_mode_lifetime(self)->IdentPrintMode{match self{
        IdentKind::Normal=>IdentPrintMode::Normal,IdentKind::Raw=>IdentPrintMode::RawLifetime,
        IdentKind::ForcedKeyword=>unreachable!(),
    }}
  }`);
  const style=definition(tk,"ast::AttrStyle","enum","rustc_ast::ast");
  const pretty=definition(s,"pprust::token_to_string","fn","rustc_ast_pretty::pprust");
  const state=definition(pretty,"State","struct",pretty.id+"::state");
  signature(pretty,"pub fn token_to_string(token:&Token)->Cow<'static,str>{State::new().token_to_string(token)}");
  signature(state,"fn token_to_string(&self,token:&tk::Token)->Cow<'static,str>{self.token_to_string_ext(token,false)}");
  signature(state,`fn token_to_string_ext(&self,token:&tk::Token,convert_dollar_crate:bool,)->Cow<'static,str>{
    let convert_dollar_crate=convert_dollar_crate.then_some(token.span);
    self.token_kind_to_string_ext(&token.kind,convert_dollar_crate)}`);
  const implementation=state.source().implementations.find(({row})=>row.includes("PrintState")&&
    bind(row,"impl<'a> PrintState<'a> for State<'a> @@body"));
  need(implementation&&!["token_to_string","token_to_string_ext","token_kind_to_string_ext"].some(k=>implementation.row.includes(k)),
    "overridden token printer");
  signature(tk,"pub enum DocFragmentKind{Sugared(CommentKind),Raw(Span),}");
  const spec=printer(ctx,state);
  const fixed=punctuation(ctx,"Token");
  return [
    `import { TokenKind as token, InvisibleOrigin, CommentKind, IdentKind } from ${q(fixed.token)};
export { token, InvisibleOrigin, CommentKind, IdentKind };
import { token_kind_to_string } from ${q(fixed.pretty)};
import { IdentPrinter, IdentPrintMode } from ${q(spec)};
import { format, match_pair, type Option, None, then_some } from "@rc2ts/compat";
type AstIdent = Parameters<typeof IdentPrinter.for_ast_ident>[0];
type IdentSpan = AstIdent["span"];
${variantTags(style,"AttrStyle")}
const ast = {AttrStyle};
import * as tk from ${q(fixed.token)};
${variantTags(tk,"DocFragmentKind")}
export class Sugared {
    readonly tag = DocFragmentKind.Sugared;
    constructor(private readonly kind: CommentKind) {}
    get comment() { return this.kind; }
}
export type DocFragmentKindValue = Sugared |
    { tag: DocFragmentKind.Raw; span: Span };
export type MetaVarKind = ${input(ctx,"rustc_ast::token::MetaVarKind")} & import("@rc2ts/atomic-words").Debug & {
    eq(other: MetaVarKind): boolean;
};
type Lit = ${input(ctx,"rustc_ast::token::Lit")} & { to_string(): string };
type Origin = { tag: InvisibleOrigin.MetaVar; kind: MetaVarKind } | { tag: InvisibleOrigin.ProcMacro };
type Variable = token.OpenInvisible | token.CloseInvisible | token.Ident | token.NtIdent | token.Literal |
    token.Lifetime | token.NtLifetime | token.DocComment;
abstract class KindValue<T extends token> {
    constructor(private readonly code: T) {}
    get tag() { return this.code; }
}
export class FixedToken extends KindValue<Exclude<token, Variable>> {}
export class InvisibleToken extends KindValue<token.OpenInvisible | token.CloseInvisible> {
    constructor(tag: token.OpenInvisible | token.CloseInvisible, readonly origin: Origin) { super(tag); }
}
export class LiteralToken extends KindValue<token.Literal> {
    constructor(readonly lit: Lit) { super(token.Literal); }
}
export class NameToken extends KindValue<token.Ident | token.Lifetime> {
    constructor(tag: token.Ident | token.Lifetime, readonly name: AstIdent["name"], readonly kind: IdentKind) { super(tag); }
}
export class NtNameToken extends KindValue<token.NtIdent | token.NtLifetime> {
    constructor(tag: token.NtIdent | token.NtLifetime, readonly ident: AstIdent, readonly kind: IdentKind) { super(tag); }
}
export class DocToken extends KindValue<token.DocComment> {
    constructor(readonly comment_kind: CommentKind, readonly attr_style: AttrStyle, readonly data: Symbol) { super(token.DocComment); }
}
type TokenKind = FixedToken | InvisibleToken | LiteralToken | NameToken | NtNameToken | DocToken;
export type Token = ${input(ctx,"rustc_ast::token::Token")} & {
    readonly kind: TokenKind;
    readonly span: IdentSpan;
    is_special_ident(): boolean;
    is_used_keyword(): boolean;
    is_unused_keyword(): boolean;
};
interface Arms<T> {
    OpenInvisible(): T;
    CloseInvisible(): T;
    Literal(lit: Lit): T;
    Ident(name: AstIdent["name"], kind: IdentKind): T;
    NtIdent(ident: AstIdent, kind: IdentKind): T;
    Lifetime(name: AstIdent["name"], kind: IdentKind): T;
    DocComment(comment: CommentKind, style: AttrStyle, data: Symbol): T;
    fixed(kind: Exclude<token, Variable>): T;
}
function match<T>(tok: TokenKind, arms: Arms<T>): T {
    if (tok instanceof FixedToken) return arms.fixed(tok.tag);
    if (tok instanceof InvisibleToken) return tok.tag===token.OpenInvisible ? arms.OpenInvisible() : arms.CloseInvisible();
    if (tok instanceof LiteralToken) return arms.Literal(tok.lit);
    if (tok instanceof NameToken) return tok.tag===token.Ident ? arms.Ident(tok.name,tok.kind) : arms.Lifetime(tok.name,tok.kind);
    if (tok instanceof NtNameToken) return tok.tag===token.NtIdent ? arms.NtIdent(tok.ident,tok.kind) : arms.Lifetime(tok.ident.name,tok.kind);
    if (tok instanceof DocToken) return arms.DocComment(tok.comment_kind,tok.attr_style,tok.data);
    throw TypeError("invalid token kind");
}`,
    ...identModes(tk),docComment(state),printMethods(state,pretty),
  ];
}
