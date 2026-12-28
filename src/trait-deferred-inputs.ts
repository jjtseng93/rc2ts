import {choiceDiagnostics} from "./choice-diagnostics";
import {binding} from "./flow-bindings";
import {signature} from "./lint-handler";
import type {RecordScope} from "./record-index";
import {conversionExports} from "./trait-peekable";
import type {Values} from "./trait-values";
import {need} from "./traversal-model";
import {readDirective,type Directives,type Use} from "./use";

type Inputs={errors:Set<string>;lints:Set<string>;warnings:Set<string>;spec:string;pattern:string;patternName:string};
export function deferredInputs(v:Values,uses:Use[],state:Inputs){
  const {ctx}=v,{scope}=ctx;
  const context=binding(scope,"AcceptContext","struct").owner;
  const parser=binding(scope,"ArgParser","enum").owner;
  const targets=binding(scope,"AllowedTargets","enum").owner;
  const attrs=binding(scope,"Attribute","enum").owner;
  signature(attrs,"pub enum Attribute{Parsed(AttributeKind),");
  need(attrs.find(["AttributeKind"])?.owner===scope.find(["AttributeKind"])?.owner&&
    binding(scope,"FinalizeCheckContext","struct").owner===context,"shared parser context");
  signature(targets,"pub(crate) fn check_target(&mut self,attribute_args:&str,allowed_targets:&AllowedTargets<'_>,)");
  for(const sig of [
    "pub(crate) attr_span:Span,","pub(crate) target:Target,","pub(crate) parsed_attrs:&'p[Attribute],",
    "pub(crate) fn emit_err(&self,diag:impl for<'x> Diagnostic<'x>)->AttrErrorGuaranteed",
    "pub(crate) fn emit_lint(&mut self,lint:&'static Lint,diagnostic:impl for<'x> Diagnostic<'x>+DynSend+DynSync+'static,span:impl Into<MultiSpan>,)",
    "pub(crate) fn warn_unused_duplicate(&mut self,used_span:Span,unused_span:Span,name:Symbol,future_error:bool,)",
    "pub(crate) fn expect_single<'arg>(&mut self,list:&'arg MetaItemListParser,)->Option<&'arg MetaItemOrLitParser>",
    "pub(crate) fn expect_string_literal<'arg,Arg>(&mut self,arg:&'arg Arg)->Option<Symbol> where Arg:ExpectStringLiteral,",
    "impl ExpectStringLiteral for MetaItemOrLitParser","impl ExpectStringLiteral for NameValueParser",
    "pub(crate) fn adcx(&mut self)->AttributeDiagnosticContext<'_,'f,'sess>",
    "pub(crate) fn warn_ill_formed_attribute_input(&mut self,lint:&'static Lint)",
    "pub(crate) fn expected_specific_argument(&mut self,span:Span,possibilities:&[Symbol],)->AttrErrorGuaranteed",
  ])signature(context,sig);
  for(const sig of [
    "pub enum ArgParser{NoArgs,List(MetaItemListParser),NameValue(NameValueParser),}",
    "pub fn span(&self)->Span","pub fn meta_item_no_args(&self)->Option<&MetaItemParser>",
    "pub fn path(&self)->&OwnedPathParser","pub fn word_sym(&self)->Option<Symbol>",
  ])signature(parser,sig);
  const events=[...state.errors,...state.lints],diag=binding(scope,events[0],"struct").owner;
  for(const name of events){
    need(binding(scope,name,"struct").owner===diag,"diagnostic declaration");
    v.used.add(name);
  }
  need(diag.source().uses.some(row=>{
    const imports:Directives={uses:[],modules:[]};
    return readDirective(row,0,imports)===row.length&&imports.uses.some(u=>u.local==="Diagnostic"&&u.path.join("::")==="rustc_macros::Diagnostic");
  }),"diagnostic derive");
  for(const owner of [parser,diag,context])need(owner.find(["Span"])?.owner===scope.find(["Span"])?.owner,"span identity");
  for(const lint of state.warnings)need(v.imports.get(lint)?.staticType?.owner===context.find(["Lint"])?.owner,"lint identity");
  const q=JSON.stringify,type=(owner:RecordScope,name:string)=>"import("+q(ctx.typeImport(owner,[name]))+")."+name;
  const {lines,names}=conversionExports(v,["FinalizeCheckContext","AcceptMapping"]);
  const hook=[...state.lints];
  need(hook.length===1&&state.warnings.size===2,"lint callbacks");
  const [warning,lint]=state.warnings;
  names.push(...v.functions.keys(),"AcceptMapping","FinalizeCheckContext","AcceptContext","ArgParser","Option","None","Some","unstable",
    "Attribute","find_attr","impl",...events,state.patternName,"matches","mapping");
  const code=lines.join("\n")+"\n"+v.helpers(true,true).map(s=>"export "+s).join("\n")+`
import type { AcceptMapping } from ${q(v.imports.get("AcceptMapping")!.spec)};
export type { AcceptMapping };
type Method = ReturnType<typeof Target.Method>;
export function matches(target: Target, a: number, b: number, method: Method, first: MethodKind, second: MethodKind) {
    return typeof target === "number" ? target === a || target === b : target.tag === method.tag &&
        (target.v0 === first || target.v0 === second || Bun.deepEquals(target.v0, method.v0));
}
type Slot<T> = AcceptMapping<T, AcceptContext, ArgParser>[number];
export function mapping<T>(
    path: Slot<T>[0], template: Slot<T>[1], stability: Slot<T>[2], accept: Slot<T>[3],
    otherPath: Slot<T>[0], otherTemplate: Slot<T>[1], otherStability: Slot<T>[2], other: Slot<T>[3],
): AcceptMapping<T, AcceptContext, ArgParser> {
    const bind = (first: boolean) => (self: T, cx: AcceptContext, args: ArgParser) =>
        first ? accept(self, cx, args) : other(self, cx, args);
    return [[path, template, stability, bind(true)], [otherPath, otherTemplate, otherStability, bind(false)]];
}
export { type Option, None, Some } from "@rc2ts/compat";
import type { bool } from "@rc2ts/compat";
import { impl } from ${q(state.spec)};
export { impl };
export const unstable = (gate: Parameters<typeof AttributeStability.Unstable>[0], message: string) => AttributeStability.Unstable(gate, [message]);
${choiceDiagnostics(diag.source().items,events)}
type Guaranteed = ${type(binding(context,"AttrErrorGuaranteed").owner,"AttrErrorGuaranteed")};
type Input = Parameters<typeof impl>[0];
export const Attribute = { Parsed: 0 } as const;
type Attribute = { readonly tag: 0; readonly v0: Input } | { readonly tag: 1 | 2 };
${state.pattern}
export function find_attr(attrs: readonly Attribute[], pattern: (input: Input) => boolean) {
    return attrs.some(attr => attr.tag === Attribute.Parsed && pattern(attr.v0));
}
export type FinalizeCheckContext = ${type(context,"FinalizeCheckContext")} & {
    readonly target: Target;
    readonly parsed_attrs: readonly Attribute[];
    emit_lint(lint: typeof ${lint}, diagnostic: typeof ${hook[0]}, span: Span): void;
};
export type Item = ${type(parser,"MetaItemOrLitParser")} & {
    span(): Span;
    meta_item_no_args(): { path(): { word_sym(): Symbol | null } } | null;
};
type List = ${type(parser,"MetaItemListParser")};
type Value = ${type(parser,"NameValueParser")};
export type ArgParser = ${type(parser,"ArgParser")} & (
    | { readonly tag: "NoArgs" }
    | { readonly tag: "List"; readonly v0: List }
    | { readonly tag: "NameValue"; readonly v0: Value }
);
export type AcceptContext = ${type(context,"AcceptContext")} & {
    readonly attr_span: Span;
    check_target(args: string, targets: AllowedTargets): void;
    warn_unused_duplicate(used: Span, unused: Span, name: Symbol, future_error: boolean): void;
    expect_single(list: List): Item | null;
    expect_string_literal(item: Item | Value): Symbol | null;
    emit_err(diag: Exclude<Event, typeof ${hook[0]}>): Guaranteed;
    adcx(): {
        warn_ill_formed_attribute_input(lint: typeof ${warning}): void;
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
