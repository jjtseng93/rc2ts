// The parser and its session are borrowed from callers. Resolve each
// callable dependency in the source graph; a free function needs its
// executable translated module, even when only a single name is used.
import {print,type Captures} from "./choice-head";
import {binding} from "./flow-bindings";
import {signature} from "./lint-handler";
import type {RecordScope} from "./record-index";
import {thinVector} from "./trait-constants";
import {conversionExports} from "./trait-peekable";
import type {Values} from "./trait-values";
import {need} from "./traversal-model";
import type {Use} from "./use";

export function tupleImports(v:Values,uses:Use[],a:Captures){
  const {ctx}=v,{scope}=ctx;
  const parser=binding(scope,"ArgParser","enum").owner;
  for(const sig of [
    "pub enum ArgParser{NoArgs,List(MetaItemListParser),NameValue(NameValueParser),}",
    "pub enum MetaItemOrLitParser{MetaItemParser(MetaItemParser),Lit(MetaItemLit),}",
    "pub struct MetaItemListParser{sub_parsers:ThinVec<MetaItemOrLitParser>,pub span:Span,}",
    "pub fn as_list(&self)->Option<&MetaItemListParser>","pub fn as_no_args(&self)->Result<(),Span>",
    "pub fn mixed(&self)->impl Iterator<Item=&MetaItemOrLitParser>{self.sub_parsers.iter()}",
    "pub fn meta_item(&self)->Option<&MetaItemParser>","pub fn span(&self)->Span",
    "pub fn args(&self)->&ArgParser","pub fn path(&self)->&OwnedPathParser",
    "pub fn word(&self)->Option<Ident>","pub fn word_is(&self,sym:Symbol)->bool",
  ])signature(parser,sig);
  const context=binding(scope,"AcceptContext","struct").owner;
  for(const sig of [
    "pub(crate) attr_span:Span,","pub(crate) fn adcx(&mut self)->AttributeDiagnosticContext<'_,'f,'sess>",
    "pub(crate) fn expect_no_args<'arg>(&mut self,arg:&'arg ArgParser)->Option<()>",
    "pub(crate) fn expect_list<'arg>(&mut self,args:&'arg ArgParser,span:Span,)->Option<&'arg MetaItemListParser>",
    ...["expected_no_args","expected_not_literal","expected_identifier","expected_at_least_one_argument"].map(name=>
      "pub(crate) fn "+name+"(&mut self,span:Span)->AttrErrorGuaranteed"),
    "pub(crate) fn expected_list(&mut self,span:Span,args:&ArgParser)->AttrErrorGuaranteed",
    "pub(crate) fn expected_specific_argument(&mut self,span:Span,possibilities:&[Symbol],)->AttrErrorGuaranteed",
  ])signature(context,sig);
  const ident=binding(parser,"Ident","struct").owner;
  signature(ident,"pub name:Symbol,pub span:Span,");
  signature(ident,"pub fn can_be_raw(self)->bool{self!=sym::empty&&self!=kw::Underscore&&!self.is_path_segment_keyword()}");
  const span=binding(parser,"Span","struct").owner;
  need(binding(context,"Span").owner===span&&binding(ident,"Span").owner===span&&binding(scope,"Span").owner===span,"parser span");
  const feature=scope.find(["rustc_feature","is_builtin_attr_name"]);
  need(feature?.kind==="fn"&&feature.name==="is_builtin_attr_name"&&feature.owner.local&&
    ctx.load(feature.owner)?.includes("export function is_builtin_attr_name(name: Symbol): bool"),"missing builtin name lookup");
  signature(feature.owner,"pub fn is_builtin_attr_name(name:Symbol)->bool");
  for(const owner of [ident,scope,feature.owner,parser,context])need(owner.find(["Symbol"])?.symbolType,"symbol type");
  for(const key of ["Some","None","Option"])need(scope.prelude(key),"shadowed "+key);
  need(thinVector(scope.find(["ThinVec"])),"missing vector");
  const globs=uses.filter(u=>u.glob);
  need(globs.length===1,"expected single prelude");
  for(const [id,entry] of v.imports){
    const path=uses.find(u=>!u.glob&&u.local===id)?.path??[...globs[0].path,id];
    const found=scope.find(path);
    need(found?.owner===entry.owner&&found.name===entry.id,"unresolved prelude "+id);
  }
  const q=JSON.stringify,type=(owner:RecordScope,name:string)=>"import("+q(ctx.typeImport(owner,[name]))+")."+name;
  const {lines,names}=conversionExports(v);
  const diag=a.diag[0],msg=v.diagnostics.get(diag);
  need(msg&&v.diagnostics.size===1&&!v.conversionImports&&!v.collection&&!v.host.size,"unexpected conversion");
  v.diagnostics.clear();
  names.push(...v.functions.keys(),"AcceptContext","ArgParser","ThinVec","Option","Some","None","expect","rustc_feature","diagnostics");
  v.conversionImports={names,ts:lines.join("\n")+"\n"+v.helpers().map(s=>"export "+s).join("\n")+`
import * as rustc_feature from ${q(ctx.link(feature.owner))};
export { rustc_feature };
export const diagnostics = { ${diag}: ${msg} } as const;
export { expect } from "@rc2ts/host";
export { type Option, Some, None } from "@rc2ts/compat";
import { ThinVec, SliceIter } from "@rc2ts/collections";
export { ThinVec, SliceIter };

export type Ident = ${type(ident,"Ident")} & {
    readonly span: Span;
    readonly name: { readonly text: Symbol; can_be_raw(): boolean };
};
export type Meta = ${type(parser,"MetaItemParser")} & {
    path(): { word(): Ident | null; word_is(sym: Symbol): boolean; span(): Span };
    args(): ArgParser;
};
export type Item = ${type(parser,"MetaItemOrLitParser")} & { span(): Span; meta_item(): Meta | null };
export type List = ${type(parser,"MetaItemListParser")} & { readonly span: Span; mixed(): SliceIter<Item> };
export type ArgParser = ${type(parser,"ArgParser")} & {
    as_list(): List | null;
    as_no_args(): import("@rc2ts/compat").Result<void, Span>;
};
type Guaranteed = ${type(binding(context,"AttrErrorGuaranteed").owner,"AttrErrorGuaranteed")};
export type AcceptContext = ${type(context,"AcceptContext")} & {
    readonly attr_span: Span;
    expect_no_args(args: ArgParser): void | null;
    expect_list(args: ArgParser, span: Span): List | null;
    ${print(a,"emit_lint(lint: typeof @lint, diagnostic: typeof diagnostics.@diag, span: Span): void;")}
    adcx(): {
        expected_list(span: Span, args: ArgParser): Guaranteed;
        expected_at_least_one_argument(span: Span): Guaranteed;
        expected_identifier(span: Span): Guaranteed;
        expected_not_literal(span: Span): Guaranteed;
        expected_no_args(span: Span): Guaranteed;
        expected_specific_argument(span: Span, possibilities: readonly Symbol[]): Guaranteed;
    };
};
`};
  return names;
}
