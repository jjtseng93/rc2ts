// Trait impls for a displayed tuple collection and diagnostic payloads.
// Capture the caller's names and the derive inputs independently.
import {bind,print,type Captures} from "./choice-head";
import {diagnosticState} from "./diagnostic-state";
import {definition,distinct,sections} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {stringToken} from "./record-code";
import type {RecordIndex} from "./record-index";
import {localModule} from "./scalar-cursor";
import {need} from "./traversal-model";

function providers(ctx:RecordIndex){
  const s=ctx.scope;
  const cow=s.find(["Cow"]);
  need(cow?.owner.id==="alloc::borrow"&&cow.kind==="enum"&&cow.name==="Cow","string Cow");
  const diag=definition(s,"Diag","struct","rustc_errors::diagnostic");
  definition(s,"DiagLocation","struct",diag.id);
  definition(s,"Subdiagnostic","trait",diag.id);
  signature(diag,"pub trait Subdiagnostic{fn add_to_diag(self,diag:&mut Diag<'_>);}");
  definition(s,"Span","struct","rustc_span::span_encoding");
  definition(s,"Symbol","struct","rustc_span::symbol");
  const args=definition(s,"DiagArgValue","enum","rustc_error_messages");
  definition(s,"IntoDiagArg","trait",args.id);
  signature(args,"fn full_string(self)->DiagArgValue;");
  signature(args,"pub enum DiagArgValue{Str(Cow<'static,str>),Number(i32),StrListSepByAnd(Vec<Cow<'static,str>>),}");
  const owned=args.child("diagnostic_impls");
  need(owned&&ctx.load(owned)?.includes("export { impl }"),"translated diagnostic arguments");
  const formatting=definition(s,"crate::format_diag_message","fn","rustc_errors::formatting");
  need(ctx.load(formatting)?.includes("export function format_diag_message("),"translated diagnostic formatting");
  const base=s.derive?.("Subdiagnostic","label");
  need(base?.id==="rustc_macros"&&["suggestion","primary_span","subdiagnostic"].every(attr=>
    s.derive?.("Subdiagnostic",attr)===base),"registered Subdiagnostic derives");
  const group=base.child("diagnostics"),derive=group?.child("subdiagnostic");
  signature(group,"fn subdiagnostic_derive(s:Structure<'_>)->TokenStream{SubdiagnosticDerive::new().into_tokens(s)}");
  signature(derive,"fn add_to_diag(self,#diag:&mut rustc_errors::Diag<'_>){#implementation}");
  signature(derive,"let #message=rustc_errors::format_diag_message(&#message_stream,&sub_args);");
  signature(derive,"#diag.#name(#span,#message,#code_field,#applicability,#style);");
  signature(derive,"unwrap_or_else(||quote!{rustc_errors::Applicability::Unspecified})");
  signature(group?.child("utils"),'SuggestionKind::Verbose=>{quote!{rustc_errors::SuggestionStyle::ShowAlways}}');
  const {provider}=diagnosticState({...ctx,scope:diag});
  return {args:ctx.link(owned)+"/@api",formatting:ctx.link(formatting),provider,
    span:ctx.typeImport(s,["rustc_span","Span"],true),symbol:ctx.typeImport(s,["rustc_span","Symbol"])};
}

export function diagnosticCollections(tokens:Row,index?:()=>RecordIndex){
  if(!index||!["IntoDiagArg","StrListSepByAnd","FromIterator","Subdiagnostic","span_labels"].every(t=>tokens.includes(t)))return;
  const {imports,items,header,footer}=sections(tokens);
  if(!bind(imports,`use std::borrow::Cow;
    use rustc_error_messages::{DiagArgValue,IntoDiagArg};
    use rustc_macros::Subdiagnostic;
    use rustc_span::{Span,Symbol};
    use crate::diagnostic::DiagLocation;
    use crate::{Diag,Subdiagnostic};`))return;
  // Bind related declarations in dependency order, emit in source order.
  // Delayed rendering keeps raw comments and strings out of substitution.
  const names:Captures={};
  const unused=new Set(items);
  const bodies=new Map<typeof items[number],string>();
  function item(rs:string,ts:string){
    for(const decl of unused){
      const found=bind(decl.body,rs,names);
      if(!found)continue;
      unused.delete(decl);
      Object.assign(names,found);
      bodies.set(decl,ts);
      return;
    }
    throw SyntaxError("missing diagnostic declaration "+rs.slice(0,50));
  }
  item(`impl IntoDiagArg for DiagLocation{
    fn full_string(self)->DiagArgValue{DiagArgValue::Str(Cow::from(self.to_string()))}
  }`,`export class IntoDiagArg_for_DiagLocation {
    static full_string(self: DiagLocation): DiagArgValue {
        return DiagArgValue.Str(Cow.from(self.to_string()))
    }
}`);
  item(`#[derive(Clone)] pub struct @List<@S=Symbol>(Vec<@S>);`,
    `export class @List<@S = Symbol> {
    constructor(readonly _0: Vec<@S>) {}
}`);
  item(`impl<@S> From<Vec<@S>> for @List<@S>{
    fn from(@v:Vec<@S>)->Self{@List(@v)}
  }`,`export class From_Vec_~item_for_@List {
    static from<@S>(@v: Vec<@S>): @List<@S> {
        return new @List(@v)
    }
}`);
  item(`impl<@S> FromIterator<@S> for @List<@S>{
    fn from_iter<@T:IntoIterator<Item=@S>>(@iter:@T)->Self{
      @iter.into_iter().collect::<Vec<_>>().into()
    }
  }`,`export class FromIterator_~item_for_@List {
    static from_iter<@T extends IntoIterator<@S>, @S = Item<@T>>(@iter: @T) {
        return @iter.into_iter().collect<Vec<@S>>().into()
    }
}`);
  item(`impl<@S:std::fmt::Display> IntoDiagArg for @List<@S>{
    fn full_string(self)->DiagArgValue{
      DiagArgValue::StrListSepByAnd(
        self.0.into_iter().map(|@sym|Cow::Owned(format!(@@pattern))).collect(),)
    }
  }`,`export class IntoDiagArg_for_@List {
    static full_string<@S extends Display>(self: @List<@S>): DiagArgValue {
        return DiagArgValue.StrListSepByAnd(
            Vec.into_iter(self._0).map(@sym => Cow.Owned(format(~pattern, @sym))).collect()
        )
    }
}`);
  const pattern=stringToken(names.pattern[0]);
  need(pattern==="\u0060{"+names.sym[0]+"}\u0060","captured symbol display");
  item(`pub struct @Labels{pub @spans:Vec<Span>,pub @label:&'static str,}`,
    `export class @Labels {
    public @spans!: Vec<Span>;
    public @label!: str;
}`);
  item(`impl Subdiagnostic for @Labels{
    fn add_to_diag(self,@diag:&mut Diag<'_>){@diag.span_labels(self.@spans,self.@label);}
  }`,`export class Subdiagnostic_for_@Labels {
    static add_to_diag(self: @Labels, @diag: Diag) {
        @diag.span_labels(self.@spans, self.@label)
    }
}`);
  item(`#[derive(Subdiagnostic)] #[label(@@msg)]
    pub struct @Expected{#[primary_span] pub @span:Span,pub count:usize,}`,
    `export class @Expected {
    public @span!: Span;
    public count!: usize;
}`);
  item(`#[derive(Subdiagnostic)] #[suggestion(@@hint,code=@@code,style="verbose")]
    pub struct @Indicate{#[primary_span] pub @span:Span,pub count:usize,pub @suggestion:String,}`,
    `export class @Indicate {
    public @span!: Span;
    public count!: usize;
    public @suggestion!: string;
}`);
  item(`#[derive(Subdiagnostic)] pub struct @Combined{
    #[subdiagnostic] pub @expected:@Expected,#[subdiagnostic] pub @indicate:Option<@Indicate>,}`,
    `export class @Combined {
    public @expected!: @Expected;
    public @indicate!: Option<@Indicate>;
}`);
  need(!unused.size,"untranslated diagnostic declarations");
  distinct(["List","Labels","Expected","Indicate","Combined","S","T"].map(k=>names[k][0]).concat(
    "Vec Span Symbol Diag DiagLocation DiagArgValue IntoIterator Item Display Option Cow format str usize".split(" ")));
  distinct([names.spans[0],names.label[0]]);
  distinct([names.span[0],"count",names.suggestion[0]]);
  distinct([names.expected[0],names.indicate[0]]);
  distinct(["format","Cow","self",names.sym[0]]);
  need(names.v[0]!==names.List[0]&&names.diag[0]!=="self","shadowed diagnostic binding");
  need(stringToken(names.code[0])==="{"+names.suggestion[0]+"}","captured replacement");
  const code=items.map(decl=>{
    const ts=print(names,bodies.get(decl)!).replaceAll("~item",names.S[0]).replace("~pattern",JSON.stringify(pattern));
    return [...decl.docs,...decl.comments,ts].join("\n");
  });
  const ctx=index(),s=ctx.scope,p=providers(ctx);
  ctx.provide(s,"api",collectionApi(p,names,localModule(s)));
  return [...header,`import { Cow, DiagArgValue } from "${p.args}"`,
    `import { Span, Symbol, DiagLocation, Diag, Vec, IntoIterator, Item, Display, Option, format, str, usize } from "${localModule(s,"api")}"`,
    "",code.join("\n\n"),...footer,""].join("\n");
}

function collectionApi(p:ReturnType<typeof providers>,names:Captures,local:string){
  const msg=(key:string)=>{
    const text=stringToken(names[key][0]);
    need(text&&/\{\s*\$count\s*->/.test(text)&&!text.replace(/\$count\b/g,"").includes("$"),"count selection");
    return JSON.stringify(text);
  };
  return print(names,`import { type @List, type @Expected, type @Indicate, type @Combined, From_Vec_~item_for_@List }`).replace("~item",names.S[0])+` from "${local}";
import type { Diag as Diagnostic, DiagLocation } from "${p.provider}";
import type { SuggestionSpan } from "${p.provider}_api";
import type { Span as Input } from "${p.span}";
export type { Symbol } from "${p.symbol}";
import { format_diag_message } from "${p.formatting}";
import { IntoDiagArg as Argument, type Vec as ArrayVec } from "@rc2ts/host";
export { type DiagLocation };
export type Vec<T> = ArrayVec<T>;
export type { Option, str, usize } from "@rc2ts/compat";
export type Diag = Diagnostic<unknown>;
export type Span = Input & SuggestionSpan;
export type Display = string | bigint | boolean | { to_string(): string };
export function format(pattern: string, value: Display) {
    if (pattern !== ${JSON.stringify(stringToken(names.pattern[0]))}) throw Error("invalid captured format");
    const text = typeof value === "object" ? value.to_string() : String(value);
    return pattern[0] + text + pattern[pattern.length - 1];
}

`+print(names,`class Collected<S> {
    constructor(readonly values: Vec<S>) {}
    into() { return From_Vec_~item_for_@List.from(this.values); }
}
export type Item<T> = T extends IntoIterator<infer S> ? S : never;
class Mapped<S,T> {
    constructor(readonly source: Vec<S>, readonly transform: (x: S) => T) {}
    collect() {
        const out: Vec<T> = [];
        for (const x of this.source) out.push(this.transform(x));
        return out;
    }
}
class IntoIter<S> {
    constructor(readonly source: Vec<S>) {}
    map<T>(f: (x: S) => T) { return new Mapped(this.source, f); }
}
export const Vec = { into_iter<S>(values: Vec<S>) { return new IntoIter(values); } };
export class IntoIterator<S> {
    constructor(readonly source: Iterable<S>) {}
    into_iter() { return this; }
    collect<V extends Vec<S>>(): Collected<V[number]> {
        const values: Vec<S> = [];
        for (const item of this.source) values.push(item);
        return new Collected(values);
    }
}

export class Clone_for_@List {
    static clone<S>(self: @List<S>, clone: (value: S) => S) {
        const out: Vec<S> = [];
        for (const value of self._0) out.push(clone(value));
        return From_Vec_~item_for_@List.from(out);
    }
}
export class Subdiagnostic_for_@Expected {
    static add_to_diag(self: @Expected, diag: Diag) {
        const sub_args = new Map([["count", Argument.into_diag_arg(self.count)]]);
        const message = format_diag_message({inline: ~message}, sub_args);
        diag.span_label(self.@span, message);
    }
}
export class Subdiagnostic_for_@Indicate {
    static add_to_diag(self: @Indicate, diag: Diag) {
        const sub_args = new Map([["count", Argument.into_diag_arg(self.count)]]);
        const message = format_diag_message({inline: ~hint}, sub_args);
        diag.span_suggestion_with_style(self.@span, message, self.@suggestion, "Unspecified", "ShowAlways");
    }
}
export class Subdiagnostic_for_@Combined {
    static add_to_diag(self: @Combined, diag: Diag) {
        Subdiagnostic_for_@Expected.add_to_diag(self.@expected, diag);
        if (self.@indicate !== null) Subdiagnostic_for_@Indicate.add_to_diag(self.@indicate, diag);
    }
}
`)
    .replaceAll("~item",names.S[0])
    .replace(/~(message|hint)/g,(_,name)=>msg(name==="message"?"msg":"hint"));
}
