import {choiceDiagnostics} from "./choice-diagnostics";
import type {Captures} from "./choice-head";
import {binding} from "./flow-bindings";
import {signature} from "./lint-handler";
import type {RecordScope} from "./record-index";
import {targetTags} from "./target-methods";
import {listLookup} from "./trait-list-lookup";
import {conversionExports} from "./trait-peekable";
import type {Values} from "./trait-values";
import {need} from "./traversal-model";
import {readDirective,type Directives,type Use} from "./use";

export function pairedImports(v:Values,uses:Use[],a:Captures,guard:string,issue:string,spanKey:string){
  const {ctx}=v,{scope}=ctx;
  const context=binding(scope,"AcceptContext","struct").owner;
  const parser=binding(scope,"ArgParser","enum").owner;
  need(binding(scope,"FinalizeCheckContext","struct").owner===context,"shared parser context");
  for(const sig of [
    "pub(crate) attr_span:Span,","pub(crate) target_span:Span,","pub(crate) target:Target,",
    "pub(crate) ast_target:AstTarget<'p>,","pub(crate) parsed_attrs:&'p[Attribute],",
    "pub(crate) fn emit_err(&self,diag:impl for<'x> Diagnostic<'x>)->AttrErrorGuaranteed",
    "impl<'p,'sess:'p> Deref for FinalizeCheckContext<'p,'sess>{type Target=SharedContext<'p,'sess>;fn deref(&self)->&Self::Target{&self.shared}}",
  ])signature(context,sig);
  for(const sig of [
    "pub fn as_list(&self)->Option<&MetaItemListParser>",
    "pub fn mixed(&self)->impl Iterator<Item=&MetaItemOrLitParser>{self.sub_parsers.iter()}",
    "pub fn span(&self)->Span","pub fn meta_item_no_args(&self)->Option<&MetaItemParser>",
    "pub fn path(&self)->&OwnedPathParser","pub fn word(&self)->Option<Ident>",
  ])signature(parser,sig);
  const ident=binding(parser,"Ident","struct").owner;
  signature(ident,"pub name:Symbol,pub span:Span,");
  signature(ident,"pub fn to_ident_string(self)->String{if self==sym::empty{String::new()}else{Ident::with_dummy_span(self).to_string()}}");
  signature(ident,"pub fn with_dummy_span(name:Symbol)->Ident{Ident::new(name,DUMMY_SP)}");
  signature(ident,"pub fn guess_print_mode(self)->IdentPrintMode{if self.is_raw_lifetime_guess(){IdentPrintMode::RawLifetime}else if self.is_raw_guess(){IdentPrintMode::RawIdent}else{IdentPrintMode::Normal}}");
  const ast=binding(scope,"Const","enum").owner,target=binding(scope,"AstTarget","enum");
  need(target.owner===binding(context,"AstTarget").owner&&target.owner===binding(context,"Target").owner,"target resolution");
  signature(ast,"pub enum Const{Yes(Span),No,}");
  signature(ast,"pub constness:Const,");
  signature(ast,"pub header:FnHeader,");
  signature(target.owner,`pub fn get_fn_sig(&self)->Option<&rustc_ast::ast::FnSig>{
    match self{AstTarget::Method(fn_item,_)=>Some(&fn_item.sig),AstTarget::Fn(fn_item)=>Some(&fn_item.sig),
    AstTarget::ForeignFn(fn_item)=>Some(&fn_item.sig),_=>None,}
  }`);
  const astTags=targetTags(ctx,target);
  const diag=scope.find(["diagnostics",issue])?.owner;
  need(diag?.local&&diag.source().uses.some(row=>{
    const imports:Directives={uses:[],modules:[]};
    return readDirective(row,0,imports)===row.length&&imports.uses.some(u=>u.local==="Diagnostic"&&u.path.join("::")==="rustc_macros::Diagnostic");
  }),"diagnostic derive");
  for(const owner of [parser,diag,ident,context])need(owner.find(["Span"])?.owner===scope.find(["Span"])?.owner,"span identity");
  need(ident.find(["Symbol"])?.symbolType&&scope.find(["Symbol"])?.symbolType,"symbol identity");
  const diagnostics=[a.missing[0],a.invalid[0],issue];
  for(const id of diagnostics)need(scope.find(["diagnostics",id])?.owner===diag,"diagnostic type");
  for(const id of diagnostics.slice(0,2))signature(diag,"pub(crate) struct "+id+"{#[primary_span]pub span:Span,pub name:String,}");
  signature(diag,"pub(crate) struct "+issue+"{#[primary_span]pub "+spanKey+":Span,");
  const projected=listLookup(v,guard,diag,context);
  const iter=uses.find(u=>u.local==="iter");
  need(iter?.path.join("::")==="std::iter"&&!iter.glob,"standard iterator");
  for(const id of ["iter","Const","AstTarget","diagnostics",guard])v.used.add(id);
  const {lines,names}=conversionExports(v,["ConvertFn","FinalizeCheckContext"]);
  names.push(...v.functions.keys(),"ConvertFn","FinalizeCheckContext","AcceptContext","ArgParser","Vec","iter","Const","AstTarget","diagnostics",guard,"SymbolName","None","expect");
  const q=JSON.stringify,type=(owner:RecordScope,name:string)=>"import("+q(ctx.typeImport(owner,[name]))+")."+name;
  v.conversionImports={names,ts:lines.join("\n")+"\n"+v.helpers().map(s=>"export "+s).join("\n")+`
export type { ConvertFn } from ${q(v.imports.get("ConvertFn")!.spec)};
export { ${guard} } from ${q(projected.fn)};
import { AstTarget } from ${q(astTags)};
import { Ident, Const, DUMMY_SP } from "@rc2ts/expand";
export { Const, AstTarget };
export { None } from "@rc2ts/compat";
export { expect } from "@rc2ts/host";
import { OwnedVec as Vec, SliceIter, iter } from "@rc2ts/collections";
export { Vec, SliceIter, iter };

export class SymbolName {
    constructor(private text: Symbol) {
        if (text.startsWith("'")) throw Error("expected a non-lifetime symbol");
    }
    to_ident_string() {
        if (this.text === "") return "";
        const ident = Ident.new(this.text, DUMMY_SP);
        return ident.is_raw_guess() ? "r#" + this.text : this.text;
    }
}
${choiceDiagnostics(diag.source().items,diagnostics)}
export const diagnostics = { ${diagnostics.join(", ")} } as const;
type Guaranteed = ${type(binding(context,"AttrErrorGuaranteed").owner,"AttrErrorGuaranteed")};
export type FinalizeCheckContext = import(${q(projected.spec)}).FinalizeCheckContext & {
    readonly ast_target: {
        readonly tag: typeof AstTarget[keyof typeof AstTarget];
        get_fn_sig(): { readonly header: { readonly constness: Const } } | null;
    };
    emit_err(diag: Event): Guaranteed;
};
export type Meta = ${type(parser,"MetaItemParser")} & {
    path(): { word(): { readonly name: Symbol } | null };
};
export type Item = ${type(parser,"MetaItemOrLitParser")} & { span(): Span; meta_item_no_args(): Meta | null };
export type List = ${type(parser,"MetaItemListParser")} & { mixed(): SliceIter<Item> };
export type ArgParser = ${type(parser,"ArgParser")} & { as_list(): List | null };
export type AcceptContext = ${type(context,"AcceptContext")} & {
    readonly attr_span: Span;
    emit_err(diag: Event): Guaranteed;
};
`};
}
