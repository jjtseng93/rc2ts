import {choiceDiagnostics} from "./choice-diagnostics";
import {binding} from "./flow-bindings";
import {signature} from "./lint-handler";
import type {RecordScope} from "./record-index";
import {targetTags} from "./target-methods";
import type {listLookup} from "./trait-list-lookup";
import {conversionExports} from "./trait-peekable";
import type {Values} from "./trait-values";
import {need} from "./traversal-model";
import {readDirective,type Directives,type Use} from "./use";

export function groupImports(v:Values,uses:Use[],lookup:ReturnType<typeof listLookup>,issue:string,lint:string){
  const {ctx}=v,{scope}=ctx;
  const context=binding(scope,"AcceptContext","struct").owner;
  const parser=binding(scope,"ArgParser","enum").owner;
  need(binding(scope,"FinalizeCheckContext","struct").owner===context,"shared parser context");
  for(const sig of [
    "pub(crate) attr_span:Span,","pub(crate) target_span:Span,","pub(crate) target:Target,",
    "pub(crate) ast_target:AstTarget<'p>,","pub(crate) parsed_attrs:&'p[Attribute],",
    "pub(crate) fn emit_err(&self,diag:impl for<'x> Diagnostic<'x>)->AttrErrorGuaranteed",
    "pub(crate) fn warn_unused_duplicate(&mut self,used_span:Span,unused_span:Span,name:Symbol,future_error:bool,)",
    "pub(crate) fn expect_single_element_list<'arg>(&mut self,arg:&'arg ArgParser,span:Span,)->Option<&'arg MetaItemOrLitParser>",
    "pub(crate) fn expect_no_args<'arg>(&mut self,arg:&'arg ArgParser)->Option<()>",
    "pub(crate) fn adcx(&mut self)->AttributeDiagnosticContext<'_,'f,'sess>",
    "pub(crate) fn warn_empty_attribute(&mut self,span:Span)",
    "pub(crate) fn warn_ill_formed_attribute_input(&mut self,lint:&'static Lint)",
    ...["expected_not_literal","expected_identifier","expected_list_or_no_args"].map(name=>
      "pub(crate) fn "+name+"(&mut self,span:Span)->AttrErrorGuaranteed"),
    "pub(crate) fn expected_specific_argument(&mut self,span:Span,possibilities:&[Symbol],)->AttrErrorGuaranteed",
  ])signature(context,sig);
  for(const sig of [
    "pub enum ArgParser{NoArgs,List(MetaItemListParser),NameValue(NameValueParser),}",
    "pub fn mixed(&self)->impl Iterator<Item=&MetaItemOrLitParser>{self.sub_parsers.iter()}",
    "pub fn as_single(&self)->Option<&MetaItemOrLitParser>","pub fn is_empty(&self)->bool",
    "pub fn args_span(&self)->Span","pub fn span(&self)->Span","pub fn meta_item_no_args(&self)->Option<&MetaItemParser>",
    "pub fn meta_item(&self)->Option<&MetaItemParser>","pub fn args(&self)->&ArgParser",
    "pub fn path(&self)->&OwnedPathParser","pub fn word(&self)->Option<Ident>",
    "pub fn word_is(&self,sym:Symbol)->bool","pub fn word_sym(&self)->Option<Symbol>",
  ])signature(parser,sig);
  const target=binding(scope,"AstTarget","enum"),def=binding(target.owner,"MacroDef","struct");
  need(target.owner===binding(context,"AstTarget").owner&&target.owner===binding(context,"Target").owner,"target resolution");
  signature(target.owner,"MacroDef(&'a Ident,&'a MacroDef),");
  signature(def.owner,"pub macro_rules:bool,");
  const astTags=targetTags(ctx,target);
  const diag=binding(scope,issue,"struct").owner;
  need(diag===lookup.message.owner&&diag.source().uses.some(row=>{
    const imports:Directives={uses:[],modules:[]};
    return readDirective(row,0,imports)===row.length&&imports.uses.some(u=>u.local==="Diagnostic"&&u.path.join("::")==="rustc_macros::Diagnostic");
  }),"diagnostic derive");
  for(const owner of [parser,diag,context])need(owner.find(["Span"])?.owner===scope.find(["Span"])?.owner,"span identity");
  need(parser.find(["Ident"])?.owner===scope.find(["Ident"])?.owner&&scope.find(["Symbol"])?.symbolType&&
    v.imports.get(lint)?.staticType?.owner===context.find(["Lint"])?.owner,"parser dependencies");
  signature(diag,"pub(crate) struct "+issue+"{#[primary_span]pub attr_span:Span,}");
  v.used.add("AstTarget");v.used.add(issue);
  const q=JSON.stringify,type=(owner:RecordScope,name:string)=>"import("+q(ctx.typeImport(owner,[name]))+")."+name;
  const {lines,names}=conversionExports(v,["AcceptMapping","FinalizeCheckContext","Ident"]);
  names.push(...v.functions.keys(),"AcceptMapping","FinalizeCheckContext","AcceptContext","ArgParser","ThinVec","Ident",
    "Option","None","Some","expect","AstTarget",issue,...lookup.imports);
  const code=lines.join("\n")+"\n"+v.helpers().map(s=>"export "+s).join("\n")+`
export type { AcceptMapping } from ${q(v.imports.get("AcceptMapping")!.spec)};
export { ${lookup.imports.join(", ")} } from ${q(lookup.spec)};
import { AstTarget } from ${q(astTags)};
export { AstTarget };
export { type Option, None, Some } from "@rc2ts/compat";
export { expect } from "@rc2ts/host";
import { ThinVec, SliceIter } from "@rc2ts/collections";
export { ThinVec, SliceIter };
${choiceDiagnostics(diag.source().items,[issue])}
type Guaranteed = ${type(binding(context,"AttrErrorGuaranteed").owner,"AttrErrorGuaranteed")};
export type FinalizeCheckContext = import(${q(lookup.spec)}).FinalizeCheckContext & {
    readonly ast_target: { readonly tag: typeof AstTarget.MacroDef; readonly v1: { readonly macro_rules: boolean } }
        | { readonly tag: Exclude<typeof AstTarget[keyof typeof AstTarget], typeof AstTarget.MacroDef> };
    emit_err(diag: Event): Guaranteed;
};
export type Ident = import(${q(v.imports.get("Ident")!.spec)}).Ident;
export type Meta = ${type(parser,"MetaItemParser")} & {
    path(): { word(): Ident | null; word_is(name: Symbol): boolean; word_sym(): Symbol | null };
    args(): ArgParser;
    span(): Span;
};
export type Item = ${type(parser,"MetaItemOrLitParser")} & {
    span(): Span;
    meta_item(): Meta | null;
    meta_item_no_args(): Meta | null;
};
export type List = ${type(parser,"MetaItemListParser")} & {
    readonly span: Span;
    mixed(): SliceIter<Item>;
    as_single(): Item | null;
    is_empty(): boolean;
};
export type ArgParser = ${type(parser,"ArgParser")} & (
    | { readonly tag: "NoArgs" }
    | { readonly tag: "List"; readonly v0: List }
    | { readonly tag: "NameValue"; readonly v0: ${type(parser,"NameValueParser")} & { args_span(): Span } }
);
export type AcceptContext = ${type(context,"AcceptContext")} & {
    readonly attr_span: Span;
    warn_unused_duplicate(used: Span, unused: Span, name: Symbol, future_error: boolean): void;
    expect_single_element_list(args: ArgParser, span: Span): Item | null;
    expect_no_args(args: ArgParser): void | null;
    adcx(): {
        warn_empty_attribute(span: Span): void;
        warn_ill_formed_attribute_input(lint: typeof ${lint}): void;
        expected_not_literal(span: Span): Guaranteed;
        expected_identifier(span: Span): Guaranteed;
        expected_list_or_no_args(span: Span): Guaranteed;
        expected_specific_argument(span: Span, possibilities: readonly Symbol[]): Guaranteed;
    };
};
`;
  const ordered=uses.filter(u=>!u.glob).map(u=>u.local);
  for(const key of ordered)need(v.used.has(key)||v.imports.has(key),"unused parser import "+key);
  ctx.provide(scope,"imports",code);
  const selected=[...new Set([...ordered.filter(k=>names.includes(k)),...names])];
  return "import { "+selected.join(", ")+" } from "+q(ctx.relative(scope,"imports"))+";";
}
