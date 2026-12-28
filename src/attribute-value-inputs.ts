// Type-only parser inputs use the selected frontend declarations. The
// caller provides its own parser session and diagnostic emitter.
import {definition} from "./expansion-bridge";
import {signature,variantTags} from "./lint-handler";
import {literalPayloads} from "./lint-literal";
import type {RecordIndex} from "./record-index";
import {scalarTypes} from "./scalar-cursor";
import {need} from "./traversal-model";

export function attributeValueInputs(ctx:RecordIndex){
  const s=ctx.scope;
  const ast=definition(s,"LitKind","enum","rustc_ast::ast");
  definition(s,"ast::AttrItem","struct",ast.id);
  signature(ast,"pub kind:LitKind,");
  signature(ast.parent?.()?.child("attr"),"pub fn name(&self)->Option<Symbol>");
  const version=definition(s,"RustcVersion","struct","rustc_ast::attr::version");
  const feature=definition(s,"is_builtin_attr_name","fn","rustc_feature::builtin_attrs");
  const word=definition(s,"Limit","struct","rustc_structures::limit");
  signature(version,"pub struct RustcVersion{pub major:u16,pub minor:u16,pub patch:u16,}");
  signature(feature,"pub fn is_builtin_attr_name(name:Symbol)->bool");
  signature(word,"pub struct Limit(pub usize);");
  need(ctx.load(version)?.includes("constructor(public major: u16, public minor: u16, public patch: u16)")&&
    ctx.load(feature)?.includes("export function is_builtin_attr_name(name: Symbol): bool")&&
    ctx.load(word)?.includes("export const Limit = impl.Limit({"),"attribute value providers");
  const parser=definition(s,"ArgParser","enum","rustc_attr_parsing::parser");
  definition(s,"NameValueParser","struct",parser.id);
  signature(parser,"pub fn as_lit(&self)->Option<&MetaItemLit>");
  signature(parser,"pub fn span(&self)->Span");
  signature(parser,"pub value_span:Span,");
  const diags=definition(s,"LimitInvalid","struct","rustc_attr_parsing::diagnostics");
  signature(diags,"pub value_span:Span,pub error_str:&'a str,");
  const cx=definition(s,"AcceptContext","struct","rustc_attr_parsing::context");
  for(const method of [
    "pub(crate) fn expect_single_element_list<'arg>(&mut self,arg:&'arg ArgParser,span:Span,)->Option<&'arg MetaItemOrLitParser>",
    "pub(crate) fn expect_string_literal<'arg,Arg>(&mut self,arg:&'arg Arg)->Option<Symbol> where Arg:ExpectStringLiteral,",
    "impl ExpectStringLiteral for NameValueParser",
    "pub(crate) fn adcx(&mut self)->AttributeDiagnosticContext<'_,'f,'sess>",
    "pub(crate) fn expected_integer_literal(&mut self,span:Span)->AttrErrorGuaranteed",
    "pub(crate) fn emit_err(&self,diag:impl for<'x> Diagnostic<'x>)->AttrErrorGuaranteed"
  ])signature(cx,method);
  const kind=s.find(["IntErrorKind"]);
  need(kind?.external==="core::num::error::IntErrorKind","unsigned error kind");
  need(s.find(["Symbol"])?.symbolType&&feature.find(["Symbol"])?.symbolType,"attribute symbol");
  scalarTypes(s,["u128","bool"],["Option","Some","None","Ok","Err","panic"]);
  const literals=literalPayloads(ctx,ast);
  return `import type { Span } from "@rc2ts/expand";
import type { Literal } from ${JSON.stringify(literals)};
import type { Symbol, Option } from "@rc2ts/compat";
export { Symbol, Option, Some, None, str, none, type bool, type u128, panic } from "@rc2ts/compat";
export { parse_usize } from "@rc2ts/host";
export { LitKind, type Literal } from ${JSON.stringify(literals)};
export { Limit } from ${JSON.stringify(ctx.relative(word))};
export { RustcVersion } from ${JSON.stringify(ctx.relative(version))};
export { is_builtin_attr_name } from ${JSON.stringify(ctx.relative(feature))};
export namespace ast {export interface AttrItem {name():Option<Symbol>}}
export const IntErrorKind={
    Empty:"Empty", InvalidDigit:"InvalidDigit", PosOverflow:"PosOverflow",
    NegOverflow:"NegOverflow", Zero:"Zero"
} as const;
${variantTags(parser,"ArgParser","ArgKind")}
export type ArgParser={readonly tag:ArgKind};
export interface NameValueParser {readonly value_span:Span}
export interface MetaItemOrLitParser {
    as_lit():Option<{readonly kind:Literal}>;
    span():Span;
}
export interface AcceptContext {
    readonly attr_span:Span;
    expect_single_element_list(arg:ArgParser,span:Span):Option<MetaItemOrLitParser>;
    expect_string_literal(nv:NameValueParser):Option<Symbol>;
    adcx():{expected_integer_literal(span:Span):void};
    emit_err(diag:LimitInvalid):void;
}
export interface LimitInvalid {span:Span;value_span:Span;error_str:string}
export function LimitInvalid(fields:LimitInvalid){return fields;}
`;
}
