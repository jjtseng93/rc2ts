// The context and meta-item parser are borrowed inputs. Validate the
// operations at the defining crate. The format parser and lint statics,
// unlike these inputs, must be actual translated providers.
import {read} from "./choice-head";
import {binding} from "./flow-bindings";
import type {Keys} from "./directive-format";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {members} from "./receiver-types";
import {typeName,variants} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {need} from "./traversal-model";

const q=(t:string)=>JSON.stringify(t);

function checkParser(scope:RecordScope){
  const p=binding(scope,"ArgParser","enum").owner;
  signature(p,"pub enum ArgParser{NoArgs,List(MetaItemListParser),NameValue(NameValueParser),}");
  const api:Record<string,Row>={
    ArgParser:["as_list(&self)->Option<&MetaItemListParser>","as_name_value(&self)->Option<&NameValueParser>","ignore_args(&self)"],
    MetaItemListParser:["mixed(&self)->impl Iterator<Item=&MetaItemOrLitParser>","len(&self)->usize","as_single(&self)->Option<&MetaItemOrLitParser>"],
    MetaItemParser:["ident(&self)->Option<Ident>","span(&self)->Span","args(&self)->&ArgParser","path(&self)->&OwnedPathParser"],
    MetaItemOrLitParser:["span(&self)->Span","meta_item(&self)->Option<&MetaItemParser>"],
    NameValueParser:["value_as_ident(&self)->Option<Ident>","args_span(&self)->Span"],
  };
  const result:Row=[];
  for(const [id,required] of Object.entries(api)){
    if(id!=="NameValueParser")need(binding(scope,id).owner===p,"meta-item provider");
    const methods=new Map<string,Row>();
    for(const impl of p.source().implementations){
      const r=impl.row,open=r.indexOf("{");
      if(!shape(r.slice(impl.start,open),"impl "+id))continue;
      for(const d of members(r,open)){
        const row=d.row.slice(d.start);
        if(d.vis==="pub"&&row[0]==="fn")methods.set(row[1],row.slice(1,row.indexOf("{")));
      }
    }
    for(const sig of required){
      const name=sig.split("(")[0];need(shape(methods.get(name)??[],sig),id+"::"+sig);
    }
    result.push(id);
  }
  signature(p,"pub fn get_attribute_path(&self)->AttrPath");
  signature(p,"pub struct MetaItemListParser{sub_parsers:ThinVec<MetaItemOrLitParser>,pub span:Span,}");
  return result;
}
function tags(scope:RecordScope,id:string){
  const b=binding(scope,id,"enum"),d=b.owner.source().items.get(id)!;
  return variants(d.row.slice(d.row.indexOf("{")+1,-1));
}
function names(keys:Iterable<string>){return [...keys].map(q).join(" | ");}
function values(keys:Iterable<string>){return [...keys].map(key=>typeName(key)+": "+q(key)).join(", ");}
export function gates(owner:RecordScope,id:string){
  const seen=new Map<string,string>();
  const c=binding(owner,"AcceptContext","struct").owner,api=binding(c,"AttributeParser","struct").owner;
  const provider=binding(api,"Features","struct").owner;
  for(const child of owner.children()){
    const row=child.source().tokens;
    for(let i=0;i<row.length;i++){
      if(row[i]!==id||row[i+1]!=="!")continue;
      const a=read(row.slice(i,i+5),id+"!(@feature)");
      const feature=typeName(a.feature[0]),expanded=child.expand([id],[feature]);
      need(child.macro([id])?.owner===owner&&expanded&&provider.source().tokens.includes(feature),"unresolved feature "+feature);
      const symbol=child.find(["sym",feature])?.symbolValue;
      need(symbol===feature&&expanded.includes(feature),"feature symbol "+feature);
      seen.set(feature,symbol);
    }
  }
  return [...seen.keys()];
}
export function inputs(ctx:RecordIndex,owner:RecordScope,k:Keys,features:Row,events:string){
  checkParser(owner);
  const c=binding(owner,"AcceptContext","struct").owner,api=binding(c,"AttributeParser","struct").owner;
  signature(c,"pub(crate) attr_path:AttrPath,");
  signature(c,"pub(crate) attr_span:Span,");
  signature(c,"pub(crate) ast_target:AstTarget<'p>,");
  signature(c,"impl<'f,'sess> Deref for AcceptContext<'f,'sess>{type Target=SharedContext<'f,'sess>;fn deref(&self)->&Self::Target{&self.shared}}");
  signature(c,"impl<'p,'sess:'p> Deref for SharedContext<'p,'sess>{type Target=AttributeParser<'sess>;fn deref(&self)->&Self::Target{self.cx}}");
  signature(c,"pub(crate) fn emit_lint(&mut self,lint:&'static Lint,diagnostic:impl for<'x> Diagnostic<'x>+DynSend+DynSync+'static,span:impl Into<MultiSpan>,)");
  signature(api,"pub(crate) sess:&'sess Session,");
  signature(api,"pub(crate) fn features_option(&self)->Option<&'sess Features>");
  const sess=binding(api,"Session","struct").owner;
  signature(sess,"pub fn is_nightly_build(&self)->bool");
  signature(sess,"pub fn source_map(&self)->&SourceMap");
  signature(binding(sess,"SourceMap","struct").owner,"pub fn span_to_snippet(&self,sp:Span)->Result<String,SpanSnippetError>");
  const ast=tags(owner,"AstTarget"),generic=tags(owner,"GenericParamKind");
  const gen=binding(owner,"GenericParamKind").owner;
  signature(gen,"pub params:ThinVec<GenericParam>,pub where_clause:WhereClause,pub span:Span,");
  signature(gen,"pub ident:Ident,");signature(gen,"pub kind:GenericParamKind,");
  need(generic.has("Lifetime")&&!generic.get("Lifetime")!.fields,"missing lifetime variant");
  for(const key of k.targets){
    const tuple=ast.get(key)?.tuple;
    need(tuple?.length===3&&shape(tuple[1],"&'@a Generics"),"missing generics payload "+key);
  }
  const sy=binding(owner,"Ident","struct").owner;
  signature(sy,"pub struct Ident { pub name:Symbol, pub span:Span, }");
  signature(sy,"pub fn intern(str:&str)->Self");signature(sy,"pub fn as_str(&self)->&str");
  signature(binding(owner,"InnerSpan","struct").owner,"pub fn from_inner(self,inner:InnerSpan)->Span");
  const tables=new Map<string,Row>();
  for(const path of k.symbols){
    const [id,key]=path.split("."),value=owner.find([id,key])?.symbolValue;
    need(value!==undefined,"unresolved symbol "+path);
    if(!tables.has(id))tables.set(id,[]);
    tables.get(id)!.push(typeName(key)+": "+q(value));
  }
  const span=ctx.typeImport(owner,["rustc_span","Span"],true);
  const accept=ctx.typeImport(owner,["crate","context","AcceptContext"]);
  return `import type { Event } from ${q(events)};
export { type Option, type bool, type usize, Box, type Result, Ok, Some, None, MutableOption as Slot } from "@rc2ts/compat";
export { type Vec } from "@rc2ts/collections";
export type Range<T> = { start: T, end: T };
export type Span = import(${q(span)}).Span;
export type SourceSpan = Span & { from_inner(s: Range<number>): Span };
export type Symbol = string;
export const Symbol = { intern: (s: string) => s };
interface ParsedIdent { name: Symbol; span: SourceSpan }
export type { ParsedIdent as Ident };
export interface AttrPath { span: Span; to_string(): string }
${[...tables].map(([ns,row])=>"export const "+ns+" = { "+row.join(", ")+" } as const;").join("\n")}

export const GenericParamKind = { Lifetime: "Lifetime" } as const;
export const AstTarget = { ${values(k.targets)} } as const;
export type AstTarget =
    | { tag: ${names(k.targets)}; generics: { span: Span; params: readonly { kind: ${names(generic.keys())}; ident: ParsedIdent }[] } }
    | { tag: ${names([...ast.keys()].filter(v=>!k.targets.has(v)))} };

export interface Iterator<T> { next(): T | null }
export type ArgParser = (
    | { tag: "List"; v0: MetaItemListParser }
    | { tag: "NoArgs" }
    | { tag: "NameValue"; v0: NameValueParser }
) & {
    as_list(): MetaItemListParser | null;
    as_name_value(): NameValueParser | null;
    ignore_args(): void;
};
export const ArgParser = { List: "List", NameValue: "NameValue", NoArgs: "NoArgs" } as const;

export abstract class NameValueParser {
    abstract value_as_ident(): ParsedIdent | null;
    abstract args_span(): Span;
}
export abstract class MetaItemListParser {
    abstract readonly span: Span;
    abstract len(): number;
    abstract mixed(): Iterator<MetaItemOrLitParser>;
    abstract as_single(): MetaItemOrLitParser | null;
}
export interface MetaItemParser {
    path(): { span(): Span; get_attribute_path(): AttrPath };
    ident(): ParsedIdent | null;
    args(): ArgParser;
    span(): Span;
}
export interface MetaItemOrLitParser { span(): Span; meta_item(): MetaItemParser | null }
export type Feature = ${names(features)};
export type AcceptContext = import(${q(accept)}).AcceptContext & {
    attr_span: Span;
    attr_path: AttrPath;
    ast_target: AstTarget;
    sess: {
        is_nightly_build(): boolean;
        source_map(): { span_to_snippet(span: Span): { ok(): string | null } };
    };
    emit_lint(lint: typeof import("rustc_lint_defs/builtin").MALFORMED_DIAGNOSTIC_ATTRIBUTES, event: Event, span: Span): void;
    features_option(): Record<Feature, () => boolean> | null;
};

// Keep the pair and the recursive filter types in separate allocation sites.
export class Parsed<T> { readonly ok = true; constructor(readonly value: T) {} }
export class ParseFailed<E> { readonly ok = false; constructor(readonly error: E) {} }
export type ParseResult<T, E> = Parsed<T> | ParseFailed<E>;
export class Success<T> { readonly ok = true; constructor(readonly value: T) {} }
export class Failure<E> { readonly ok = false; constructor(readonly error: E) {} }
export function Err<E extends Event>(error: E) { return new Failure(error); }
export type Outcome<T, E> = Success<T> | Failure<E>;
`;
}
