// Lower a borrowed list conversion with one checked, optional scalar
// between a required word and a variable number of trailing words.
// The fallback leaves the lookahead in place for the next iteration.
import {Guards} from "./trait-list-guards";
import {braces,print,read,type Captures} from "./choice-head";
import {binding} from "./flow-bindings";
import type {Row} from "./item-syntax";
import {signature,variantTags} from "./lint-handler";
import {typeName} from "./record-fields";
import type {RecordScope} from "./record-index";
import type {Type} from "./receiver-types";
import {thinVector} from "./trait-constants";
import {integerTags} from "./trait-return";
import {need} from "./traversal-model";
import type {Values} from "./trait-values";

const q=JSON.stringify;
function words(v:Values,a:Captures,role:string,method:string){
  const b=binding(v.ctx.scope,a[role][0],"enum"),owner=b.owner;
  const ts=v.ctx.load(owner),label=a[method][0];
  need(ts&&ts.includes("export const "+b.name+" = {")&&ts.includes(label+"(): readonly Symbol[]")&&
    ts.includes("): Result<"+b.name+", void>")&&owner.source().implementations.some(impl=>{
      const r=impl.row.slice(impl.start);
      return r[1]==="FromStr"&&r[2]==="for"&&r[3]===b.name&&r.includes("from_str");
    }),"missing string conversion provider "+b.name);
  need(owner.source().implementations.some(d=>d.row[d.start+1]===b.name&&d.row.includes(label)),
    "missing associated symbols "+label);
  v.used.add(b.name);
  return b;
}

export function conversionExports(v:Values,omit:Row=[]){
  const lines:Row=[],names:Row=[];
  for(const [name,dep] of v.imports){
    if(name==="AcceptContext"||name==="ArgParser"||omit.includes(name))continue;
    const prefix=dep.value?"":"type ";
    if(!dep.value)lines.push("export type "+name+" = import("+q(dep.spec)+")."+dep.id+";");
    else lines.push("import "+prefix+"{ "+dep.id+(name===dep.id?"":" as "+name)+" } from "+q(dep.spec)+";",
      "export "+prefix+"{ "+name+" };");
    names.push(name);
  }
  for(const [name,items] of v.symbols??[]){
    lines.push("export const "+name+" = { "+[...items].map(([k,val])=>k+": "+q(val)).join(", ")+" } as const;");
    names.push(name);
  }
  for(const [name,line] of v.factories??[]){
    lines.push(line);
    names.push(name);
  }
  return {lines,names};
}

function imports(v:Values,a:Captures){
  const {ctx}=v,scope=ctx.scope;
  const mode=words(v,a,"First","firstSet"),item=words(v,a,"Element","itemsSet");
  need(mode.owner===item.owner&&mode.name!==item.name&&scope.find(["FromStr"])?.external==="core::str::traits::FromStr","paired FromStr");
  const record=binding(scope,a.record[0],"struct"),kind=binding(scope,"AttributeKind","enum");
  const tag=scope.variant([kind.name,a.variant[0]]);
  const variant=v.graph.lookup(kind).model?.members.get(a.variant[0]);
  const arg=variant?.args[0],box=arg?.args[0],payload=box?.args[0]?.binding;
  need(kind.owner===record.owner&&tag?.owner===kind.owner&&variant?.args.length===1&&arg?.name==="Option"&&
    box?.name==="Box"&&payload?.name===record.name&&payload.owner===record.owner,"boxed local output");
  const d=record.owner.source().items.get(record.name)!;
  read(d.row.slice(d.start),"struct @record{pub @head:@First,pub @width:u32,pub @input:ThinVec<@Element>,pub @last:@Element,}",a);
  need(d.vis==="pub"&&record.owner.find([mode.name])?.owner===mode.owner&&record.owner.find([item.name])?.owner===item.owner&&
    thinVector(record.owner.find(["ThinVec"]))&&thinVector(scope.find(["ThinVec"])),"record field types");

  const parser=binding(scope,"ArgParser","enum").owner;
  need(binding(scope,"MetaItemOrLitParser","enum").owner===parser,"mixed parser identity");
  for(const sig of [
    "pub enum ArgParser{NoArgs,List(MetaItemListParser),NameValue(NameValueParser),}",
    "pub enum MetaItemOrLitParser{MetaItemParser(MetaItemParser),Lit(MetaItemLit),}",
    "pub struct MetaItemListParser{sub_parsers:ThinVec<MetaItemOrLitParser>,pub span:Span,}",
    "pub fn mixed(&self)->impl Iterator<Item=&MetaItemOrLitParser>{self.sub_parsers.iter()}",
    "pub fn meta_item(&self)->Option<&MetaItemParser>","pub fn span(&self)->Span",
    "pub fn args(&self)->&ArgParser","pub fn path(&self)->&OwnedPathParser",
    "pub fn word(&self)->Option<Ident>",
  ])signature(parser,sig);
  signature(parser,"pub fn meta_item(&self)->Option<&MetaItemParser>{match self{MetaItemOrLitParser::MetaItemParser(parser)=>Some(parser),MetaItemOrLitParser::Lit(_)=>None,}}");
  const context=binding(scope,"AcceptContext","struct").owner;
  for(const sig of [
    "pub(crate) attr_span:Span,","pub(crate) fn adcx(&mut self)->AttributeDiagnosticContext<'_,'f,'sess>",
    "pub(crate) fn expect_no_args<'arg>(&mut self,arg:&'arg ArgParser)->Option<()>",
    ...["expected_list_or_no_args","expected_identifier","expected_at_least_one_argument"].map(name=>
      "pub(crate) fn "+name+"(&mut self,span:Span)->AttrErrorGuaranteed"),
    "pub(crate) fn expected_specific_argument(&mut self,span:Span,possibilities:&[Symbol],)->AttrErrorGuaranteed",
  ])signature(context,sig);
  const ast=binding(scope,"LitKind","enum").owner;
  need(binding(parser,"MetaItemLit","struct").owner===ast,"literal type");
  signature(ast,"pub kind:LitKind,");
  signature(ast,"Int(Pu128,LitIntType),");
  const packed=binding(ast,"Pu128","struct").owner;
  signature(packed,"pub struct Pu128(pub u128);");
  signature(packed,"pub fn get(self)->u128{self.0}");
  const literal=integerTags(ctx,ast,"LitKind","Int","LitIntType","get");
  const ident=binding(parser,"Ident","struct").owner;
  signature(ident,"pub fn as_str(&self)->&str{self.name.as_str()}");
  const span=binding(parser,"Span","struct").owner;
  const position=span.find(["crate","BytePos"])?.owner;
  signature(position,"pub fn with_lo(self,lo:BytePos)->Span");
  signature(position,"pub fn hi(self)->BytePos");
  need(binding(context,"Span").owner===span&&binding(ident,"Span").owner===span,"parser span");
  for(const key of ["Some","None","TryInto","Box","Ok","Option"])need(scope.prelude(key),"shadowed "+key);
  const type=(owner:RecordScope,name:string)=>"import("+q(ctx.typeImport(owner,[name]))+")."+name;

  for(const k of ["FromStr","MetaItemOrLitParser","LitKind","ThinVec",record.name])v.used.add(k);
  const {lines,names}=conversionExports(v);
  names.push(...v.functions.keys(),"AcceptContext","ArgParser","MetaItemOrLitParser","LitKind","ThinVec",mode.name,item.name,record.name,"Option","Some","None","Box","u32");
  need(!v.conversionImports&&!v.collection&&!v.host.size,"unexpected extra conversion");
  v.conversionImports={names,ts:lines.join("\n")+"\n"+v.helpers().map(s=>"export "+s).join("\n")+"\n"+print(a,`
import { @First, @Element } from ${q(ctx.link(mode.owner))};
export { @First, @Element };`)+`
export { LitKind } from ${q(literal)};
export { u32 } from "@rc2ts/host";
export { type Option, Some, None, Box } from "@rc2ts/compat";
import { ThinVec, SliceIter } from "@rc2ts/collections";
export { ThinVec, SliceIter };
`+print(a,`type Data = { @head: @First; @width: number; @input: ThinVec<@Element>; @last: @Element };
export type @record = ${type(record.owner,record.name)} & Data;
export function @record(fields: Data) { return fields as @record; }

`)+`export type Span = ${type(span,"Span")} & { hi(): number; with_lo(lo: number): Span };
export type Ident = ${type(ident,"Ident")} & { readonly span: Span; as_str(): string };
export type Meta = ${type(parser,"MetaItemParser")} & {
    path(): { word(): Ident | null };
    span(): Span;
    args(): ArgParser;
};
type Lit = ${type(ast,"MetaItemLit")} & { readonly kind: import(${q(literal)}).Input };
${variantTags(parser,"MetaItemOrLitParser")}
export type Item = ${type(parser,"MetaItemOrLitParser")} & {
    span(): Span;
    meta_item(): Meta | null;
} & (
    | { readonly tag: MetaItemOrLitParser.MetaItemParser; readonly meta: Meta }
    | { readonly tag: MetaItemOrLitParser.Lit; readonly lit: Lit }
);
export type List = ${type(parser,"MetaItemListParser")} & { readonly span: Span; mixed(): SliceIter<Item> };
export type ArgParser = ${type(parser,"ArgParser")} & (
    | { readonly tag: "NoArgs" }
    | { readonly tag: "List"; readonly v0: List }
    | { readonly tag: "NameValue"; readonly v0: ${type(parser,"NameValueParser")} }
);
type Guaranteed = ${type(binding(context,"AttrErrorGuaranteed").owner,"AttrErrorGuaranteed")};
export type AcceptContext = ${type(context,"AcceptContext")} & {
    readonly attr_span: Span;
    expect_no_args(args: ArgParser): void | null;
    adcx(): {
        expected_at_least_one_argument(span: Span): Guaranteed;
        expected_list_or_no_args(span: Span): Guaranteed;
        expected_identifier(span: Span): Guaranteed;
        expected_specific_argument(span: Span, possibilities: readonly Symbol[]): Guaranteed;
    };
};
`};
}

export function peekableConversion(v:Values,key:string,body:Row,locals:Map<string,Type>,params:Row,target:string){
  const [cx,args]=[...locals];
  need(params.length===2&&cx[1].binding?.name==="AcceptContext"&&args[1].binding?.name==="ArgParser"&&target==="AttributeKind",
    "borrowed argument list conversion");
  const g=new Guards(body,v.bodyNotes);
  let a=g.list({cx:[cx[0]],args:[args[0]]});
  a=read(g.take(),"let mut @items=@list.mixed().peekable();",a);
  g.lines.push(print(a,"const @items = @list.mixed().peekable();"),"");
  a=read(g.take(),"let Some(@arg)=@items.next() else {@cx.adcx().expected_at_least_one_argument(@list.span);return None;};",a);
  g.guard("first",print(a,"@items.next()"),print(a,"@cx.adcx().expected_at_least_one_argument(@list.span)"));
  const result=g.word({cx:a.cx},a.arg,"first",false);
  g.lines.push("");
  const width=g.lookahead(a);
  g.lines.push("");
  a=g.collect({...a,First:result.type,firstSet:result.set,head:result.value,width});
  a=read(g.take(),"Some(AttributeKind::@variant(Some(Box::new(@record{@head,@width,@input:@values,@last,}))))",a);
  need(g.pos===body.length,"unconsumed conversion body");
  imports(v,a);
  const names=["cx","args","attr","list","items","head","width","current","values","last"].map(k=>typeName(a[k][0]));
  const all=[...names,...v.conversionImports!.names,"first","meta","word","next","parsed","converted","ident","item","Number"];
  need(new Set(all).size===all.length,"temporary collision");
  g.lines.push(print(a,`return Some(AttributeKind.@variant(Some(Box.new(@record({
    @head: @head.value,
    @width,
    @input: @values,
    @last,
})))));`));
  return typeName(key)+"("+params.join(", ")+"): Option<AttributeKind> "+braces(g.lines.join("\n"));
}
