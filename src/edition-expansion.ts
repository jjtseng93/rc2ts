// Expansion wrappers that choose the target macro from the call-site
// edition. The context supplies hygiene and the original AST builders.
import type {RecordIndex} from "./record-index";
import type {Row} from "./item-syntax";
import {shape,requireShape,type Capture} from "./record-repetitions";
import {signature} from "./lint-handler";
import {need} from "./traversal-model";
import {definition,distinct,macroDependencies,sections} from "./expansion-bridge";

function context(ctx:RecordIndex,delimiter:string,release:string){
  const s=ctx.scope,{base,span}=macroDependencies(ctx);
  definition(s,"MacEager","struct",base.id);
  const tok=definition(s,"Delimiter","enum","rustc_ast::token");
  definition(s,"sym","mod","rustc_span::symbol");
  definition(s,"rustc_span::Symbol","struct","rustc_span::symbol");
  const ed=definition(s,"Edition","enum","rustc_span::edition");
  const hygiene=definition(s,"rustc_span::hygiene::ExpnData","struct","rustc_span::hygiene");
  definition(s,"rustc_span::hygiene::SyntaxContext","struct",hygiene.id);
  need(s.prelude("Some")&&s.primitive("bool")&&["Parenthesis","Brace","Bracket"].includes(delimiter),"edition imports");
  signature(tok,"pub enum Delimiter {Parenthesis, Brace, Bracket, Invisible(InvisibleOrigin),}");
  signature(span,"pub fn ctxt(self)->SyntaxContext");
  signature(hygiene,"pub fn outer_expn_data(self)->ExpnData");
  for(const field of ["allow_internal_unstable:Option<Arc<[Symbol]>>","call_site:Span","edition:Edition"])
    signature(hygiene,"pub "+field+",");
  signature(base,"pub fn with_call_site_ctxt(&self, span:Span)->Span");
  signature(base,"pub fn expr(v: Box<ast::Expr>) -> Box<dyn MacResult>");
  const build=base.parent?.()?.child("build");
  signature(build,"pub fn std_path(&self, span:Span, components:&[Symbol])->Path");
  signature(build,"pub fn macro_call(&self, span:Span,path:Path,delim:Delimiter,tokens:TokenStream,)->Box<ast::MacCall>");
  signature(build,"pub fn expr_macro_call(&self, span:Span, call:Box<ast::MacCall>)->Box<ast::Expr>");
  const v=s.variant(["Edition",release]);
  need(v?.owner===ed&&v.name==="Edition"&&v.variant===release&&ctx.load(ed)?.includes("export enum Edition"),"edition discriminant");
  const link=ctx.link(ed,ed.id.replaceAll("::","/"));
  const spec=ctx.inputs(s,[
    'import type { Span as Location, TokenStream, Path, MacCall, Expr, Delimiter } from "@rc2ts/expand";',
    'import type { Edition } from '+JSON.stringify(link)+';',
    'export type Symbol = string;',
    'interface ExpnData {',
    '    readonly allow_internal_unstable: readonly Symbol[] | null;',
    '    readonly call_site: Span;',
    '    readonly edition: Edition;',
    '}',
    'export interface Span extends Location {',
    '    ctxt(): { outer_expn_data(): ExpnData };',
    '}',
    'export interface ExtCtxt {',
    '    with_call_site_ctxt(span: Span): Span;',
    '    std_path(span: Span, components: Symbol[]): Path;',
    '    macro_call(span: Span, path: Path, delim: Delimiter, tokens: TokenStream): MacCall;',
    '    expr_macro_call(span: Span, call: MacCall): Expr;',
    '}',''
  ].join("\n"));
  return [
    'import { Delimiter, TokenStream, ExpandResult, MacEager, MacroExpanderResult, sym } from "@rc2ts/expand";',
    'import { Edition } from '+JSON.stringify(link)+';',
    'import type { Span, Symbol, ExtCtxt } from '+JSON.stringify(spec)+';',
  ];
}

export function editionExpansion(input:Row,index:(()=>RecordIndex)|undefined){
  if(!index||!input.includes("MacroExpanderResult")||!input.includes("outer_expn_data"))return;
  const {header,imports,items,footer}=sections(input);
  if(!shape(imports,"use rustc_ast::token::Delimiter;use rustc_ast::tokenstream::TokenStream;use rustc_expand::base::*;"+
    "use rustc_span::edition::Edition; use rustc_span::{Span,sym};")||items.length<3)return;
  const ctx=index(),s=ctx.scope;
  function symbol(key:string){
    // Resolve the checked table only when expanding a matching macro.
    const {sym}:typeof import("../output/rustc_span/src/symbol.partial")=require("../output/rustc_span/src/symbol.partial");
    const b=s.find(["sym",key]);
    need(b?.kind==="const"&&b.name===key&&b.owner.id==="rustc_span::symbol::sym_generated"&&
      Object.hasOwn(sym,key)&&b.symbolValue===sym[key as keyof typeof sym],"expansion symbol "+key);
    return "sym."+key;
  }
  const a:Capture=Object.create(null),b:Capture=Object.create(null);
  const route=items.pop()!,shared=items.pop()!;
  requireShape(route.body,"pub(crate) fn @choose(mut @loc:Span)->bool{loop{let @data=@loc.ctxt().outer_expn_data();"+
    "if let Some(@names)=@data.allow_internal_unstable && @names.contains(&sym::@feature){@loc=@data.call_site;continue;}"+
    "break @data.edition>=Edition::@release;}}",a);
  requireShape(shared.body,"fn @apply<'@life>(@mac:rustc_span::Symbol,@cx:&'@life ExtCtxt<'_>,@sp:Span,@tt:TokenStream,)->MacroExpanderResult<'@life>{"+
    "let @sp=@cx.with_call_site_ctxt(@sp);ExpandResult::Ready(MacEager::expr(@cx.expr_macro_call("+
    "@sp,@cx.macro_call(@sp,@cx.std_path(@sp,&[sym::@root,@mac]),Delimiter::@delimiter,@tt),)))}",b);
  const global=["ExpandResult","MacEager","Delimiter","TokenStream","MacroExpanderResult","Edition","ExtCtxt","Span","sym","Symbol",a.choose,b.apply];
  const wrappers=items.map(item=>{
    const w:Capture={choose:a.choose,apply:b.apply};
    requireShape(item.body,"pub(crate) fn @name<'@life>(@cx:&'@life mut ExtCtxt<'_>,@sp:Span,@tt:TokenStream,)->MacroExpanderResult<'@life>{"+
      "let @mac=if @choose(@sp){sym::@newer}else{sym::@older};@apply(@mac,@cx,@sp,@tt)}",w);
    global.push(w.name);
    return {item,w};
  });
  distinct([...global,b.mac,b.cx,b.sp,b.tt]);
  distinct([...global,a.loc,a.names,a.data]);
  const body:Row=[];
  for(const {item,w} of wrappers){
    const {name,cx,sp,tt,mac}=w;
    distinct([...global,cx,sp,tt,mac]);
    body.push("",...item.docs,"export function "+name+"("+cx+": ExtCtxt, "+sp+": Span, "+tt+": TokenStream): MacroExpanderResult {",
      ...item.comments.map(t=>"    "+t),
      "    let "+mac+" = "+a.choose+"("+sp+") ? "+symbol(w.newer)+" : "+symbol(w.older)+";",
      "    return "+b.apply+"("+[mac,cx,sp,tt].join(", ")+");","}");
  }
  const {apply,mac,cx,sp,tt,delimiter}=b,{choose,loc,names,data,release}=a;
  body.push("",...shared.docs,"function "+apply+"("+mac+": Symbol, "+cx+": ExtCtxt, "+sp+": Span, "+tt+": TokenStream): MacroExpanderResult {",
    ...shared.comments.map(t=>"    "+t),"    "+sp+" = "+cx+".with_call_site_ctxt("+sp+");",
    "    return ExpandResult.Ready(MacEager.expr("+cx+".expr_macro_call(",
    "        "+sp+",",
    "        "+cx+".macro_call("+sp+", "+cx+".std_path("+sp+", ["+symbol(b.root)+", "+mac+"]), Delimiter."+delimiter+", "+tt+"),",
    "    )));","}","",...route.docs,"export function "+choose+"("+loc+": Span): boolean {",
    ...route.comments.map(t=>"    "+t),"    while (true) {",
    "        let "+data+" = "+loc+".ctxt().outer_expn_data();",
    "        let "+names+" = "+data+".allow_internal_unstable;",
    "        if ("+names+"?.includes("+symbol(a.feature)+")) {",
    "            "+loc+" = "+data+".call_site;","            continue;","        }",
    "        return "+data+".edition >= Edition."+release+";","    }","}",...footer,"");
  return [...header,...context(ctx,delimiter,release),...body].join("\n");
}
