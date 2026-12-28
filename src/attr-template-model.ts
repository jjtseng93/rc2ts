// Inputs observed by template validation. Resolve every borrowed method
// and re-export before reusing the parser's concrete path and span types.
import {binding} from "./flow-bindings";
import {api} from "./linked-schema";
import {signature} from "./lint-handler";
import type {RecordIndex,RecordScope} from "./record-index";
import {requireShape,shape} from "./record-repetitions";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";
import {numericEnum} from "./unit-enum";

export function attrPath(ctx:RecordIndex,s:RecordScope){
  const b=binding(s,"AttrPath","struct"),owner=b.owner,d=owner.source().items.get(b.name)!;
  requireShape(d.row.slice(d.start),"struct AttrPath{pub segments:Box<[Symbol]>,pub span:Span,}",{});
  const method=api(b,"from_ast");
  requireShape(method,`fn from_ast(path:&ast::Path,lower_span:impl Copy+Fn(Span)->Span)->Self{
    AttrPath{segments:path.segments.iter().map(|i|i.ident.name).collect::<Vec<_>>().into_boxed_slice(),span:lower_span(path.span),}
  }`,{});
  const ast=owner.find(["ast","Path"])?.owner;
  need(ast&&ast===s.find(["ast","Path"])?.owner&&["Span","Symbol"].every(k=>binding(s,k).owner===binding(owner,k).owner),
    "inconsistent path inputs");
  signature(ast,"pub segments:ThinVec<PathSegment>,");
  signature(ast,"pub struct PathSegment{pub ident:Ident,");
  const spec=ctx.provide(owner,"path",[
    'export type * as ast from "@rc2ts/expand";',
    'export { type Span, BorrowedVec as Vec } from "@rc2ts/expand";',
    'export type { Box, Symbol } from "@rc2ts/compat";',""
  ].join("\n"));
  const ts=[
    'import { ast, Span, Symbol, Box, Vec } from '+JSON.stringify(spec)+';',
    'export interface AttrPath { segments: Box<Symbol[]>; span: Span; }',
    'export const AttrPath = {',
    '    from_ast(path: ast.Path, lower_span: (span: Span) => Span): AttrPath {',
    '        return {',
    '            segments: Vec(path.segments).iter().map(i => i.ident.name).collect<Vec<Symbol>>().into_boxed_slice(),',
    '            span: lower_span(path.span)',
    '        };',
    '    }',
    '};',""
  ].join("\n");
  const source=["use rustc_ast::ast;use rustc_span::{Span,Symbol};",...d.row,"impl AttrPath{pub",...method,"}"].join(" ");
  checkSimilarity(owner.id+"::AttrPath::from_ast",source,ts);
  return ctx.provide(owner,"AttrPath",ts);
}

export function templateInputs(s:RecordScope){
  const template=binding(s,"AttributeTemplate","struct"),decl=template.owner.source().items.get(template.name)!;
  need(decl.attrs.some(a=>shape(a,"derive(Clone,Copy,Default)")),"unverified template defaults");
  requireShape(decl.row.slice(decl.start),`struct AttributeTemplate{
    pub word:bool,pub list:Option<&'static [&'static str]>,pub one_of:&'static [Symbol],
    pub name_value_str:Option<&'static [&'static str]>,pub docs:Option<&'static str>,
  }`,{});
  const ast=binding(s,"MetaItem","struct").owner;
  signature(ast,"pub struct MetaItem{pub unsafety:Safety,pub path:Path,pub kind:MetaItemKind,pub span:Span,}");
  signature(ast,"pub enum MetaItemKind{Word,List(ThinVec<MetaItemInner>),NameValue(MetaItemLit),}");
  signature(ast,"pub fn is_str(&self)->bool");
  signature(ast,"pub enum Safety{Unsafe(Span),Safe(Span),Default,}");
  const attr=ast.parent?.()?.child("attr");
  for(const method of ["is_word(&self)->bool","meta_item_list(&self)->Option<&[MetaItemInner]>",
    "has_name(&self,name:Symbol)->bool","meta_item(&self)->Option<&MetaItem>","span(&self)->Span"])
    signature(attr,"pub fn "+method);
  const psess=binding(s,"ParseSess","struct").owner;
  signature(psess,"pub fn dcx(&self)->DiagCtxtHandle<'_>");
  const cx=binding(psess,"DiagCtxtHandle","struct").owner;
  signature(cx,"pub fn emit_err(self,err:impl Diagnostic<'a>)->ErrorGuaranteed");
  signature(cx,"pub fn struct_span_err(self,span:impl Into<MultiSpan>,msg:impl Into<DiagMessage>,)->Diag<'a>");
  const diag=binding(cx,"Diag","struct").owner;
  signature(diag,"with_fn!{with_span_suggestions,pub fn span_suggestions(&mut self,sp:Span,msg:impl Into<DiagMessage>,suggestions:impl IntoIterator<Item=String>,applicability:Applicability,)->&mut Self");
  signature(diag,"pub fn note(&mut self,msg:impl Into<DiagMessage>)->&mut Self");
  signature(diag,"pub fn emit(mut self)");
  const errors=s.find(["errors","InvalidAttrUnsafe"]),e=errors?.owner.source().items.get("InvalidAttrUnsafe");
  need(e&&e.attrs.some(a=>shape(a,"derive(Diagnostic)")),"invalid attribute diagnostic");
  requireShape(e.row.slice(e.start),"struct InvalidAttrUnsafe{#[primary_span] #[label(\"this is not an unsafe attribute\")] pub span:Span,pub name:AttrPath,}",{});
  const app=binding(s,"Applicability","enum"),d=app.owner.source().items.get(app.name)!;
  const tags=numericEnum(app.name,d.row.slice(d.start+3,-1),app.owner.id+"::"+app.name);
  need(tags.discriminants.has("HasPlaceholders")&&diag.find(["Applicability"])?.owner===app.owner,"suggestion applicability");
  return {ast,psess,app,tags,template};
}

export function validationContracts(ctx:RecordIndex,s:RecordScope,symbols:Map<string,string>){
  const {app,tags}=templateInputs(s),path=attrPath(ctx,s),spec=ctx.provide(app.owner,app.name,tags.ts);
  return ctx.provide(s,"imports",[
    'import type { Span, Path as AstPath, Safety } from "@rc2ts/expand";',
    'import { AttrStyle as Style } from "@rc2ts/expand";',
    'import type { AttrPath } from '+JSON.stringify(path)+';',
    'import type { Applicability } from '+JSON.stringify(spec)+';',
    'export { AttrPath } from '+JSON.stringify(path)+';',
    'export { Applicability } from '+JSON.stringify(spec)+';',
    'export { Option, record, matchesTag as matches, type Symbol } from "@rc2ts/compat";',
    'export { identity, utf8_compare, type Span } from "@rc2ts/expand";',
    'export const sym = { '+[...symbols].map(([k,v])=>k+": "+JSON.stringify(v)).join(", ")+' };',
    'export type AttributeTemplate = { word: boolean; list: readonly string[] | null; one_of: readonly string[]; name_value_str: readonly string[] | null; docs: string | null };',
    'export interface MetaItemInner { is_word(): boolean; has_name(name: string): boolean; meta_item(): MetaItem | null; span(): Span }',
    'export type Kind = { tag: "Word" } | { tag: "List"; items: MetaItemInner[] } | { tag: "NameValue"; lit: { kind: { is_str(): boolean } } };',
    'export interface MetaItem { unsafety: Safety; kind: Kind; span: Span; path: AstPath; is_word(): boolean; meta_item_list(): readonly MetaItemInner[] | null }',
    'export namespace ast {',
    '    export type AttrStyle = Style;',
    '    export const AttrStyle = Style;',
    '    export type Path = AstPath;',
    '    export type MetaItemKind = Kind;',
    '    export type MetaItem = importMeta;',
    '}',
    'type importMeta = MetaItem;',
    'export namespace errors { export interface InvalidAttrUnsafe { tag: "InvalidAttrUnsafe"; name: AttrPath; span: Span } }',
    'export interface Err {',
    '    with_span_suggestions(s: Span, message: string, values: string[], applicability: Applicability): Err;',
    '    note(message: string): Err;',
    '    emit(): void;',
    '}',
    'export interface ParseSess { dcx(): { emit_err(d: errors.InvalidAttrUnsafe): unknown; struct_span_err(s: Span, msg: string): Err } }',""
  ].join("\n"));
}
