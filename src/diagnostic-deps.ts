import {builder,type Owned,type DiagnosticInputs} from "./diagnostic-builder";
import {diagnosticState} from "./diagnostic-state";
import {members} from "./receiver-types";
import type {Declaration} from "./record-index";
import {shape} from "./record-repetitions";

import {basename} from "node:path";
import {bind,read} from "./choice-head";
import {definition} from "./expansion-bridge";
import {parts,type Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {stringToken} from "./record-code";
import {typeName,variants} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {checkSimilarity} from "./similarity";
import {diagnosticValue} from "./text-diagnostic-impls";
import {need} from "./traversal-model";

const q=JSON.stringify;

// Resolve the enum in its own scope. The declaration renderer requests
// the original numeric enum, which remains the only source of ordinals.
export function diagDisplay(ctx:RecordIndex,name:string){
  const b=ctx.scope.find([name]);
  need(b?.kind==="enum"&&b.name===name&&b.owner.local,"unit enum conversion");
  const owner=b.owner,{items,implementations,uses}=owner.source();
  const entry=items.get(name)!;
  const members=variants(entry.row.slice(entry.start+3,-1));
  const arms:Row=[];
  const found=implementations.filter(d=>bind(d.row,`impl IntoDiagArg for @name @@body`,{name:[name]}));
  need(found.length===1,"one diagnostic conversion for "+name);
  const impl=found[0].row,a=read(impl,`impl IntoDiagArg for @name{
    fn full_string(self)->rustc_errors::DiagArgValue{match self{@@@arms}}
  }`,{name:[name]});
  const root=definition(owner,"IntoDiagArg","trait","rustc_error_messages");
  definition(owner,"DiagArgValue","enum",root.id);
  definition(owner,"rustc_errors::DiagArgValue","enum",root.id);
  const take=uses.find(r=>bind(r,"use rustc_errors::{DiagArgValue,IntoDiagArg};"));
  const cow=uses.find(r=>bind(r,"use std::borrow::Cow;"));
  need(cow&&take&&owner.find(["Cow"])?.external==="alloc::borrow::Cow","diagnostic conversion imports");
  signature(root,"pub enum DiagArgValue{Str(Cow<'static,str>),Number(i32),StrListSepByAnd(Vec<Cow<'static,str>>),}");
  signature(root,"fn full_string(self)->DiagArgValue;");
  signature(root,"fn into_diag_arg(self,_path:&mut Option<std::path::PathBuf>)->DiagArgValue where Self:Sized,{self.full_string()}");
  for(const part of parts(a.arms)){
    const p=read(part,"@name::@variant=>DiagArgValue::Str(Cow::Borrowed(@@text))",a);
    const key=typeName(p.variant[0]),value=members.get(key),text=stringToken(p.text[0]);
    need(value&&!value.fields&&!value.tuple&&typeof text==="string","unit conversion arm");
    members.delete(key);
    arms.push("        case "+name+"."+key+": return DiagArgValue.Str(Cow.Borrowed("+q(text)+"));");
  }
  need(!members.size,"missing conversion arm");
  const variant=diagnosticValue(ctx,root);
  const spec="./"+basename(ctx.relative(owner,name+".enum"));
  const ts=`import { Cow } from "@rc2ts/host";
import { DiagArgValue } from ${q(variant)};
import { ${name} } from ${q(spec)};

export function full_string(self: ${name}): DiagArgValue {
    switch (self) {
${arms.join("\n")}
    }
}
`;
  checkSimilarity(owner.id+"::"+name+"::full_string",[...cow,...take,...impl].join(" "),ts);
  return ctx.provide(owner,name+".full_string",ts);
}

export function dependencyDiagnostics(ctx:RecordIndex,rows:Declaration[],comments:Map<Declaration,Row>,pending:Row,impls:Declaration[],
  render:(row:Row,classes:ReadonlyMap<string,Owned>)=>string){
  const s=ctx.scope;
  const owner=definition(s,"Diag","struct","rustc_errors::diagnostic");
  definition(s,"Diagnostic","trait",owner.id);
  signature(owner,"pub trait Diagnostic<'a>{#[must_use] #[track_caller] fn into_diag(self,dcx:DiagCtxtHandle<'a>,level:Level)->Diag<'a>;}");
  const msg=s.macro(["msg"]);
  need(msg?.owner.id==="rustc_macros"&&msg.name==="msg","inline message");
  signature(msg.owner,"#[proc_macro] pub fn msg(input:TokenStream)->TokenStream{diagnostics::msg_macro(input)}");
  signature(msg.owner.child("diagnostics")?.child("message"),"quote!{rustc_errors::DiagMessage::Inline(std::borrow::Cow::Borrowed(#message))}");
  // Both tuple variants return the same input field by reference. Use the
  // original borrowed value once, with no copy or JSON re-parsing.
  const tuple=definition(s,"TargetTuple","enum","rustc_target::spec::tuple");
  signature(tuple,`pub enum TargetTuple {
    TargetTuple(String),TargetJson{#[stable_hash(ignore)]path_for_rustdoc:PathBuf,tuple:String,contents:String,},
  }`);
  signature(tuple,`pub fn tuple(&self)->&str{match *self{
    TargetTuple::TargetTuple(ref tuple)|TargetTuple::TargetJson{ref tuple,..}=>{tuple}
  }}`);
  need(s.prelude("String")&&s.prelude("Vec")&&s.find(["PathBuf"])?.external==="std::path::PathBuf"&&
    tuple.find(["PathBuf"])?.external==="std::path::PathBuf"&&tuple.prelude("String"),"standard path and string carriers");
  const span=definition(s,"Span","struct","rustc_span::span_encoding");
  signature(span,`pub fn is_dummy(self)->bool{match self.kind(){
    SpanKind::InlineCtxt(span)=>span.lo==0&&span.len==0,
    SpanKind::InlineParent(span)=>span.lo==0&&span.len==0,
    SpanKind::InlinePair(span)=>span.lo==0&&span.len==0,
    SpanKind::Interned(span)=>span.data().is_dummy(),
  }}`);
  signature(span.parent?.(),"pub fn is_dummy(self)->bool{self.lo.0==0&&self.hi.0==0}");
  const symbol=definition(s,"Symbol","struct","rustc_span::symbol");
  signature(symbol,`pub fn as_str(&self)->&str{with_session_globals(|session_globals| unsafe {
    std::mem::transmute::<&str,&str>(session_globals.symbol_interner.get_str(*self))
  })}`);
  const session=definition(s,"rustc_session::utils::was_invoked_from_cargo","fn","rustc_session::utils");
  need(ctx.load(session)?.includes("export function was_invoked_from_cargo()"),"translated cargo environment helper");
  const {provider,origin,multi}=diagnosticState(ctx);
  const raw:Row=[],inputs:DiagnosticInputs={environment:new Map(),symbols:new Map(),conversions:new Map(),tuple:"TargetTuple"};
  const imports:Row=[],types:Row=[];
  const constants=new Map<string,string>(),classes=new Map<string,Owned>();
  let spans=false,group=false;
  for(const d of rows){
    raw.push(...comments.get(d)!);
    if(d.row[d.start]==="impl")continue;
    if(!group&&bind(d.row,"use rustc_errors::{Diag,DiagCtxtHandle,Diagnostic,Level,msg};")){
      raw.push("use","rustc_errors","::","Diagnostic",";");group=true;
    }else if(!spans&&bind(d.row,"use rustc_span::{Span,Symbol,sym};")){
      raw.push("use","rustc_span","::","{","Span",",","Symbol","}",";");spans=true;
    }else{
      const item=shape(d.row,"use crate::@provider::@name;");
      if(item&&s.find([item.name])?.kind==="enum"){
        const k=typeName(item.name),conversion="IntoDiagArgFor"+k;
        inputs.conversions.set(k,conversion);
        imports.push("export * as "+conversion+" from "+q(diagDisplay(ctx,k))+";");
        types.push(conversion);
      }
      raw.push(...d.row);
    }
  }
  need(group&&spans&&inputs.conversions.size,"diagnostic dependency imports");
  for(const d of impls){
    const i=d.row.indexOf("{");
    const head=shape(d.row.slice(0,i),"impl Diagnostic<'_> for @name");
    const [m,...rest]=members(d.row,i);
    const record=rows.find(e=>e.row[e.start]==="struct"&&e.row[e.start+1]===head?.name);
    need(head&&record&&m&&!rest.length&&!classes.has(head.name),"diagnostic family impl");
    classes.set(head.name,builder(ctx,record,m,{name:head.name,life:"a"},constants,inputs));
  }
  need(inputs.symbols.size&&inputs.environment.size,"resolved symbols and compile-time variables");
  const data=render([...raw,...pending],classes);
  imports.push('export { Diag } from '+q(provider)+';',
    'export type { DiagCtxtHandle, Level } from '+q(origin)+';',
    'export { MultiSpan } from '+q(multi)+';',
    'import type { ErrCode } from '+q(origin)+';',
    'export { type Location as Loc, BytePath as PathBuf, type String } from "@rc2ts/host";',
    'import type { BytePath } from "@rc2ts/host";',
    'export function msg(inline:string) { return { inline }; }',
    'export const sym = '+q(Object.fromEntries(inputs.symbols))+' as const;',
    'export const env: { '+[...inputs.environment.keys()].map(k=>"readonly "+k+": string").join("; ")+' } = '+q(Object.fromEntries(inputs.environment))+';',
    'import * as utils from '+q(ctx.link(session))+';',
    'export const rustc_session = { utils };');
  for(const [name,value] of constants)imports.push("export const "+name+" = "+value+";");
  const lines:Row=[];
  for(const line of data.split("\n")){
    const m=/^import (type )?\{ (.*) \} from ("[^"]+");$/.exec(line);
    if(!m){lines.push(line);continue;}
    const ids=m[2].split(", "),rest=ids.filter(k=>!["Span","PathBuf","TargetTuple","String"].includes(k));
    if(rest.length)imports.push('export '+(m[1]??"")+'{ '+rest.join(", ")+' } from '+m[3]+';');
    if(ids.includes("Span"))imports.push('import type { Span as RustSpan } from '+m[3]+';',
      'import { Span as Range } from "@rc2ts/lexer";','export type Span = RustSpan & Range;','export const Span = Range;');
    if(ids.includes("TargetTuple"))imports.push('import type { TargetTuple as Input } from '+m[3]+';',
      'export type TargetTuple = Input & ({kind:"TargetTuple",tuple:string} | {kind:"TargetJson",path_for_rustdoc:BytePath,tuple:string,contents:string});');
    types.push(...ids.map(k=>k.split(" as ").at(-1)!));
  }
  const names=[...types,"Diag","DiagCtxtHandle","Level","msg","MultiSpan","sym","rustc_session","env","Loc",...constants.keys()];
  need(new Set(names).size===names.length,"distinct imports");
  ctx.provide(s,"imports",imports.join("\n")+"\n");
  return ['import { '+names.join(", ")+' } from '+q(ctx.relative(s,"imports"))+';',...lines].join("\n");
}
