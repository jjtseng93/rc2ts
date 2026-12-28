import {tsName} from "./rust";
import type {RecordIndex} from "./record-index";
import type {Row} from "./item-syntax";
import {shape,requireShape,type Capture} from "./record-repetitions";
import {signature} from "./lint-handler";
import {need} from "./traversal-model";
import {definition,distinct,sections} from "./expansion-bridge";
import {localModule} from "./scalar-cursor";

// Token-stream handlers with a dummy result. Keep the parser and pretty
// printer as checked inputs until their implementations can be linked.
function stream(ctx:RecordIndex,span:string){
  const s=ctx.scope;
  const base=definition(s,"ExtCtxt","struct","rustc_expand::base");
  definition(s,"DummyResult","struct",base.id);
  definition(s,"ExpandResult","enum",base.id);
  definition(s,"MacroExpanderResult","type",base.id);
  definition(s,"TokenStream","struct","rustc_ast::tokenstream");
  definition(s,span,"struct","rustc_span::span_encoding");
  signature(base,"pub type MacroExpanderResult<'cx>=ExpandResult<Box<dyn MacResult+'cx>,()>;");
  return base;
}

function printSource(ctx:RecordIndex){
  const s=ctx.scope,base=stream(ctx,"rustc_span::Span");
  signature(base,"pub fn any_valid(span:Span)->Box<dyn MacResult+'static>");
  definition(s,"pprust","mod","rustc_ast_pretty");
  const pp=definition(s,"pprust::tts_to_string","fn","rustc_ast_pretty::pprust");
  signature(pp,"pub fn tts_to_string(tokens:&TokenStream)->String{State::new().tts_to_string(tokens)}");
  need(s.prelude("println")&&!s.macro(["println"]),"println macro");
  ctx.provide(s,"api",`import type {TokenStream} from "@rc2ts/expand";
export type {TokenStream};
export namespace rustc_span { export type Span=import("@rc2ts/expand").Span; }
export {println} from "@rc2ts/host";
export interface pprust { tts_to_string(tokens:TokenStream):string; }
`);
}
function messageSource(ctx:RecordIndex,parse:string){
  const s=ctx.scope,base=stream(ctx,"Span");
  signature(base,"pub fn any(span:Span,guar:ErrorGuaranteed)->Box<dyn MacResult+'static>");
  signature(base,"pub fn dcx(&self)->DiagCtxtHandle<'a>");
  signature(base,"fn mark_scope_with_compile_error(&mut self,parent_node:NodeId);");
  signature(base,"pub lint_node_id:NodeId,");
  const parent=s.parent?.();
  need(parent,"missing macro crate");
  const util=definition(s,parse,"fn",parent.id+"::util");
  signature(util,"pub(crate) fn "+parse+"(cx:&mut ExtCtxt<'_>,span:Span,tts:TokenStream,name:&str,)->ExpandResult<Result<Symbol,ErrorGuaranteed>,()>");
  need(s.prelude("Ok")&&s.prelude("Err"),"string parse result");
  ctx.provide(s,"api",`import {TokenStream, Span, DummyResult, ExpandResult} from "@rc2ts/expand";
export {TokenStream, type Span, DummyResult, ExpandResult, type MacroExpanderResult} from "@rc2ts/expand";
type ErrorGuaranteed=Parameters<typeof DummyResult.any>[1];
type NodeId=import("@rc2ts/expand").ExtCtxt["current_expansion"]["lint_node_id"];
export interface ExtCtxt {
    readonly current_expansion:{readonly lint_node_id:NodeId};
    readonly resolver:{mark_scope_with_compile_error(parent_node:NodeId):void};
    dcx():{span_err(span:Span,msg:string):ErrorGuaranteed};
}
export type Parse=(cx:ExtCtxt,span:Span,tts:TokenStream,name:string)=>
    ExpandResult<{Ok:{to_string():string}}|{Err:ErrorGuaranteed},void>;
`);
}

export function diagnosticExpansion(input:Row,index:(()=>RecordIndex)|undefined){
  if(!index||!input.includes("MacroExpanderResult")||!input.includes("DummyResult")||
     !(input.includes("tts_to_string")||input.includes("mark_scope_with_compile_error")))return;
  const {header,imports,items,footer}=sections(input);
  if(items.length!==1)return;
  const [item]=items;
  const common="use rustc_ast::tokenstream::TokenStream;",base="use rustc_expand::base::{DummyResult,ExpandResult,ExtCtxt,MacroExpanderResult};";
  const printer=shape(imports,common+"use rustc_ast_pretty::pprust;"+base);
  const error=shape(imports,common+base+"use rustc_span::Span;use crate::util::@parse;");
  if(!printer&&!error)return;
  const a:Capture=error??{};
  const span=printer?"rustc_span::Span":"Span";
  const [name,...rest]=item.body.filter(t=>t.startsWith('"'));
  need(name&&rest.length===0&&/^"[^"\\]*"$/.test(name),"macro string");
  requireShape(item.body,`pub(crate) fn @fn<'@life>(@cx:&'@life mut ExtCtxt<'_>,@sp:${span},@tt:TokenStream,)->MacroExpanderResult<'@life>{
    ${printer?`println!("{}",pprust::tts_to_string(&@tt));ExpandResult::Ready(DummyResult::any_valid(@sp))`:
    `let ExpandResult::Ready(@mac)=@parse(@cx,@sp,@tt,${name})else{return ExpandResult::Retry(());};
     let @value=match @mac{Ok(@v)=>@v,Err(@e)=>return ExpandResult::Ready(DummyResult::any(@sp,@e)),};
     let @guar=@cx.dcx().span_err(@sp,@value.to_string());
     @cx.resolver.mark_scope_with_compile_error(@cx.current_expansion.lint_node_id);
     ExpandResult::Ready(DummyResult::any(@sp,@guar))`}
  }`,a);
  const {fn,life,cx,sp,tt,parse,mac,guar}=a;
  const value=error?tsName(a.value):"";
  distinct([fn,cx,sp,tt,"TokenStream","ExpandResult","DummyResult","MacroExpanderResult","ExtCtxt",
     ...(printer?["println","pprust","rustc_span"]:[mac,parse,...(value===a.value?[value]:[]),guar,"result","Span","Parse"])]);
  const ctx=index(),spec=JSON.stringify(localModule(ctx.scope,"api"));
  if(printer)printSource(ctx);
  else messageSource(ctx,parse);
  const start=printer?[
    'import { TokenStream, pprust, rustc_span, println } from '+spec+';',
    'import { DummyResult, ExpandResult, ExtCtxt, MacroExpanderResult } from "@rc2ts/expand";'
  ]:['import { TokenStream, DummyResult, ExpandResult, ExtCtxt, MacroExpanderResult, Span, Parse } from '+spec+';'];
  return [...header,...start,"",...item.docs,`export function ${fn}<$${life}>(`,
    `    ${cx}: ExtCtxt,`,`    ${sp}: ${span.replace("::",".")},`,`    ${tt}: TokenStream,`,
    printer?"    pprust: pprust,":`    ${parse}: Parse,`,`): MacroExpanderResult<$${life}> {`,
    ...(printer?[`    println("{}", pprust.tts_to_string(${tt}));`]:[
      `    let result = ${parse}(${cx}, ${sp}, ${tt}, ${name});`,
      '    if ("Retry" in result) return result;',`    let ${mac} = result.Ready;`,"",
      `    if ("Err" in ${mac}) return ExpandResult.Ready(DummyResult.any(${sp}, ${mac}.Err));`,
      `    let ${value} = ${mac}.Ok;`,
      `    let ${guar} = ${cx}.dcx().span_err(${sp}, ${value}.to_string());`,
      `    ${cx}.resolver.mark_scope_with_compile_error(${cx}.current_expansion.lint_node_id);`]),
    "",...item.comments.map(t=>"    "+t),
    `    return ExpandResult.Ready(DummyResult.${printer?"any_valid("+sp+")":"any("+sp+", "+guar+")"});`,
    "}",...footer,""].join("\n");
}
