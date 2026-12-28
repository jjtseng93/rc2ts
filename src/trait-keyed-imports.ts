import {choiceDiagnostics} from "./choice-diagnostics";
import {bind,read,type Captures} from "./choice-head";
import {binding} from "./flow-bindings";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {stringToken} from "./record-code";
import type {RecordScope} from "./record-index";
import {matchRows} from "./record-repetitions";
import {conversionExports} from "./trait-peekable";
import type {ParsedKey} from "./trait-keyed-options";
import type {Values} from "./trait-values";
import {need} from "./traversal-model";
import {readDirective,type Directives,type Use} from "./use";

// IntoDiagArg for a finite enum. Keep its own spelling table independent
// of the accepted parser input (for example a hyphen vs an underscore).
function diagnosticTable(v:Values,id:string,scope:RecordScope){
  const b=binding(scope,id,"enum"),entries=v.graph.lookup(b).model?.members;
  need(entries&&b.owner===v.ctx.scope.find([id])?.owner,"diagnostic enum origin");
  const imports:Directives={uses:[],modules:[]};
  for(const row of b.owner.source().uses)readDirective(row,0,imports);
  for(const path of ["std::borrow::Cow","rustc_error_messages::DiagArgValue","rustc_error_messages::IntoDiagArg"])
    need(imports.uses.some(u=>u.path.join("::")===path&&u.local===u.path.at(-1)),"unresolved diagnostic trait");
  const impls=b.owner.source().implementations.flatMap(d=>{
    const a=bind(d.row.slice(d.start),`impl IntoDiagArg for @ty {
      fn full_string(self)->DiagArgValue {
        let @arg=match self @@cases;DiagArgValue::Str(Cow::Borrowed(@arg))
      }
    }`,{ty:[id]});
    return a?[a]:[];
  });
  need(impls.length===1,"diagnostic enum conversion");
  const arms=matchRows(["match","self",...impls[0].cases],2);
  need(arms?.length===entries.size,"non-exhaustive diagnostic enum");
  const strings=new Map<string,string>();
  for(const {pattern,expr} of arms){
    const key=read(pattern,"@ty::@tag",{ty:[id]}).tag[0],msg=stringToken(expr[0]);
    need(expr.length===1&&msg!==undefined&&entries.has(key)&&!strings.has(key),"diagnostic text");
    strings.set(key,msg);
  }
  const cases=[...entries.keys()].map(key=>"        case "+id+"."+key+": return "+JSON.stringify(strings.get(key))+";");
  return "function "+id+"Text(value: "+id+"): string {\n    switch (value) {\n"+cases.join("\n")+"\n    }\n}";
}

function diagnostics(v:Values,a:Captures,types:Row,span:RecordScope){
  const {scope}=v.ctx;
  const id=a.missing[0],second=a.diag[0];
  const owner=scope.find(["diagnostics",id])?.owner;
  need(owner?.local&&owner===scope.find(["diagnostics",second])?.owner&&owner.find(["Span"])?.owner===span&&
    owner.source().uses.some(row=>{
      const d:Directives={uses:[],modules:[]};
      return readDirective(row,0,d)===row.length&&d.uses.some(u=>u.local==="Diagnostic"&&u.path.join("::")==="rustc_macros::Diagnostic");
    }),"diagnostic namespace");
  const items=owner.source().items;
  function fields(name:string,expected:Map<string,string>){
    const d=items.get(name);
    need(d&&scope.accessible(owner!,d.vis),"inaccessible diagnostic");
    const row=d.row.slice(d.start+3,-1);
    for(const [key,ty] of expected)need(row.some((t,i)=>t==="pub"&&row[i+1]===key&&row[i+2]===":"&&
      row[i+3]===ty&&row[i+4]===","),"wrong diagnostic payload");
    need(row.filter(t=>t==="pub").length===expected.size,"unexpected fields");
  }
  const labels=new Map([[a.attr[0],"Span"],[a.rhs[0],"Span"]]);
  fields(id,labels);
  fields(second,new Map([...labels,[a.left[0],types[0]],[a.right[0],types[1]],[a.lhs[0],"Span"]]));
  const table=new Map(types.map(t=>[t,t+"Text"]));
  return [...types.map(t=>diagnosticTable(v,t,owner)),choiceDiagnostics(items,[id,second],table),
    "export const diagnostics = { "+id+", "+second+" } as const;"].join("\n");
}

export function optionImports(v:Values,uses:Use[],keys:ParsedKey[],a:Captures){
  const {ctx}=v,{scope}=ctx;
  const parser=binding(scope,"ArgParser","enum").owner;
  need(binding(scope,"NameValueParser","struct").owner===parser,"argument parser");
  signature(parser,"pub struct NameValueParser{pub eq_span:Span,value:MetaItemLit,pub value_span:Span,}");
  signature(parser,"pub fn mixed(&self)->impl Iterator<Item=&MetaItemOrLitParser>{self.sub_parsers.iter()}");
  signature(parser,"pub fn span(&self)->Span");
  const context=binding(scope,"AcceptContext","struct").owner;
  for(const sig of [
    "pub(crate) attr_span:Span,","pub(crate) fn adcx(&mut self)->AttributeDiagnosticContext<'_,'f,'sess>",
    "pub(crate) fn expect_list<'arg>(&mut self,args:&'arg ArgParser,span:Span,)->Option<&'arg MetaItemListParser>",
    "pub(crate) fn expect_name_value<'arg,Arg>(&mut self,arg:&'arg Arg,span:Span,name:Option<Symbol>,)->Option<Arg::Output<'arg>> where Arg:ExpectNameValue,",
    "impl ExpectNameValue for MetaItemOrLitParser{type Output<'a>=(Ident,&'a NameValueParser);",
    "pub(crate) fn expect_string_literal<'arg,Arg>(&mut self,arg:&'arg Arg)->Option<Symbol> where Arg:ExpectStringLiteral,",
    "impl ExpectStringLiteral for NameValueParser{",
    "pub(crate) fn duplicate_key(&mut self,span:Span,key:Symbol)->AttrErrorGuaranteed",
    "pub(crate) fn expected_specific_argument(&mut self,span:Span,possibilities:&[Symbol],)->AttrErrorGuaranteed",
    "pub(crate) fn emit_err(&self,diag:impl for<'x> Diagnostic<'x>)->AttrErrorGuaranteed",
  ])signature(context,sig);
  const ident=binding(context,"Ident","struct").owner;
  signature(ident,"pub name:Symbol,pub span:Span,");
  const span=binding(scope,"Span","struct");
  for(const owner of [parser,scope,ident,context]){
    need(owner.find(["Span"])?.owner===span.owner&&owner.find(["Symbol"])?.symbolType,"symbol and span origins");
  }
  for(const key of ["Some","None","Option"])need(scope.prelude(key),"shadowed "+key);
  for(const id of ["ArgParser","NameValueParser","MetaItemOrLitParser","MetaItemListParser"])
    need(context.find([id])?.owner===parser,"unresolved parser type");
  v.use(span);
  v.used.add("NameValueParser");v.used.add("diagnostics");
  const q=JSON.stringify,type=(owner:RecordScope,name:string)=>"import("+q(ctx.typeImport(owner,[name]))+")."+name;
  const {lines,names}=conversionExports(v);
  need(!v.collection&&!v.host.size&&uses.every(u=>!u.glob&&u.path.at(-1)===u.local),"expected named imports");
  names.push(...v.functions.keys(),"AcceptContext","ArgParser","NameValueParser","Option","Some","None","Mut","diagnostics");
  const diag=diagnostics(v,a,keys.map(k=>k.ty),span.owner);
  v.conversionImports={names,ts:lines.join("\n")+"\n"+v.helpers().map(s=>"export "+s).join("\n")+`
export { type Option, Some, None, Mut } from "@rc2ts/compat";
import { SliceIter } from "@rc2ts/collections";
export { SliceIter };
${diag}
export type NameValueParser = ${type(parser,"NameValueParser")} & { readonly value_span: Span };
export type ArgParser = ${type(parser,"ArgParser")};
export type Item = ${type(parser,"MetaItemOrLitParser")} & { span(): Span };
export type List = ${type(parser,"MetaItemListParser")} & { mixed(): SliceIter<Item> };
export type Ident = ${type(ident,"Ident")} & { readonly name: Symbol };
type Guaranteed = ${type(binding(context,"AttrErrorGuaranteed").owner,"AttrErrorGuaranteed")};
export type AcceptContext = ${type(context,"AcceptContext")} & {
    readonly attr_span: Span;
    expect_list(args: ArgParser, span: Span): List | null;
    expect_name_value(item: Item, span: Span, name: Symbol | null): [Ident, NameValueParser] | null;
    expect_string_literal(value: NameValueParser): Symbol | null;
    emit_err(diag: Event): Guaranteed;
    adcx(): {
        duplicate_key(span: Span, key: Symbol): Guaranteed;
        expected_specific_argument(span: Span, possibilities: readonly Symbol[]): Guaranteed;
    };
};
`};
}
