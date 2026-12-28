// Keep passive data as structural input (including the original public
// fields), with static methods accepting the same values by ownership.
import {bind,read} from "./choice-head";
import type {Owned} from "./diagnostic-builder";
import {diagnosticState} from "./diagnostic-state";
import {definition,distinct} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {stringToken} from "./record-code";
import {memberName,recordFields,typeName} from "./record-fields";
import type {Declaration,RecordIndex} from "./record-index";
import {need} from "./traversal-model";

const q=JSON.stringify;
function literal(token:Row){
  const text=stringToken(token[0]);
  need(text!==undefined&&token.length===1,"literal diagnostic label");
  return q(text);
}
function labelImpl(d:Declaration,rows:Declaration[]){
  const t=d.row;
  need(!d.vis&&!d.attrs.length,"unconditional diagnostic method");
  const named=bind(t,`impl Subdiagnostic for @name {
    fn add_to_diag(self,@diag:&mut Diag<'_>){
      @diag.span_label(self.@span,msg!(@@text).arg(@@key,self.@value).format(),);
    }
  }`);
  const builder=named?undefined:read(t,`impl<'@a> Diagnostic<'@a> for @name @@body`);
  const name=typeName((named??builder!).name[0]);
  const record=rows.find(e=>e.row[e.start]==="struct"&&e.row[e.start+1]===name);
  need(record?.vis&&record.row[record.start+2]==="{","local named diagnostic record");
  const fields=recordFields(record.row.slice(record.start+3,-1),()=>true);
  function field(row:Row,ty:string){
    const id=memberName(row[0]),f=fields.get(id);
    need(f?.vis&&!f.initial&&ty===f.type.join(""),"expected "+ty+" diagnostic field");
    return "self."+id;
  }
  if(named){
    const diag=typeName(named.diag[0]),sp=field(named.span,"Span"),v=field(named.value,"bool");
    distinct([diag,"self","msg","DiagMessageAddArg","EagerDiagMessageBuilder"]);
    const value="msg("+literal(named.text)+")";
    return {name,code:`    static add_to_diag(self: ${name}, ${diag}: Diag<unknown>) {
        ${diag}.span_label(${sp}, EagerDiagMessageBuilder.format(
            DiagMessageAddArg.arg(${value}, ${literal(named.key)}, ${v})));
    }`};
  }
  const h=builder!;
  const track=bind(h.body,`{#[track_caller] fn into_diag(self,@cx:DiagCtxtHandle<'@a>,@level:Level)->Diag<'@a> @@steps}`,h);
  const a=track??read(h.body,`{fn into_diag(self,@cx:DiagCtxtHandle<'@a>,@level:Level)->Diag<'@a> @@steps}`,h);
  const life="$"+typeName(a.a[0]),cx=typeName(a.cx[0]),level=typeName(a.level[0]);
  const args=["self","at","Diag","msg","MultiSpan",cx,level];
  const head=`    static into_diag<${life}>(self: ${name}, ${cx}: DiagCtxtHandle<${life}>, ${level}: Level, at: Loc): Diag<${life}> {`;
  const plain=bind(a.steps,`{let mut @diag=Diag::new(@cx,@level,self.@symbol.to_string());@diag.span(self.@span);@diag}`,a);
  if(plain){
    const d=typeName(plain.diag[0]);
    distinct([...args,d]);
    return {name,code:`${head}
        let ${d} = Diag.new(${cx}, ${level}, ${field(plain.symbol,"Symbol")}.toString(), at);
        ${d}.span(MultiSpan.from_span(${field(plain.span,"Span")}));
        return ${d};
    }`};
  }
  distinct(args);
  const list=read(a.steps,`{Diag::new(@cx,@level,msg!(@@text),).with_span(self.@spans.clone()) @@@calls}`,a);
  const lines=[head,"        return Diag.new("+cx+", "+level+", msg("+literal(list.text)+"), at)",
    "            .with_span(MultiSpan.from_spans("+field(list.spans,"Vec<Span>")+".slice()))"];
  for(let i=0;i<list.calls.length;i+=9){
    const call=read(list.calls.slice(i,i+9),".with_span_labels(self.@src,@@label)");
    lines.push("            .with_span_labels("+field(call.src,"Vec<Span>")+", "+literal(call.label)+")");
  }
  lines[lines.length-1]+=";";
  lines.push("    }");
  return {name,code:lines.join("\n")};
}

export function labelModule(ctx:RecordIndex,rows:Declaration[],comments:Map<Declaration,Row>,pending:Row,impls:Declaration[],
    render:(row:Row,classes:ReadonlyMap<string,Owned>)=>string){
  const s=ctx.scope;
  const owner=definition(s,"Diag","struct","rustc_errors::diagnostic");
  definition(s,"Subdiagnostic","trait",owner.id);
  definition(s,"Diagnostic","trait",owner.id);
  definition(s,"MultiSpan","struct","rustc_error_messages");
  signature(owner,"pub trait Subdiagnostic{fn add_to_diag(self,diag:&mut Diag<'_>);}");
  signature(owner,"pub trait Diagnostic<'a>{#[must_use] #[track_caller] fn into_diag(self,dcx:DiagCtxtHandle<'a>,level:Level)->Diag<'a>;}");
  const fmt=definition(s,"DiagMessageAddArg","trait","rustc_errors::formatting");
  need(ctx.load(fmt)?.includes("export class DiagMessageAddArgForDiagMessage "),"eager message builder");
  const symbol=definition(s,"Symbol","struct","rustc_span::symbol");
  signature(symbol,"impl fmt::Display for Symbol{fn fmt(&self,f:&mut fmt::Formatter<'_>)->fmt::Result{fmt::Display::fmt(self.as_str(),f)}}");
  const msg=s.macro(["msg"]);
  need(msg?.owner.id==="rustc_macros"&&msg.name==="msg","inline message");
  signature(msg.owner,"#[proc_macro] pub fn msg(input:TokenStream)->TokenStream{diagnostics::msg_macro(input)}");
  signature(msg.owner.child("diagnostics")?.child("message"),"quote!{rustc_errors::DiagMessage::Inline(std::borrow::Cow::Borrowed(#message))}");
  const {multi,provider,origin}=diagnosticState(ctx);
  const methods=new Map<string,string>(),raw:Row=[];
  for(const impl of impls){
    const {name,code}=labelImpl(impl,rows);
    need(!methods.has(name),"repeated diagnostic implementation");
    methods.set(name,[...comments.get(impl)!,code].join("\n"));
  }
  let builder=false,group=false;
  for(const d of rows){
    if(d.row[d.start]==="impl")continue;
    if(d.row[d.start]==="struct"&&d.row.at(-1)==="}"){
      const open=d.row.indexOf("{",d.start);
      need(open>0&&d.vis,"public record");
      for(const field of recordFields(d.row.slice(open+1,-1),()=>true).values())
        need((field.vis==="pub"||field.vis==="crate")&&!field.initial,"public diagnostic field");
    }
    raw.push(...comments.get(d)!);
    if(!builder&&bind(d.row,"use rustc_errors::formatting::DiagMessageAddArg;")){builder=true;continue;}
    if(!group&&bind(d.row,"use rustc_errors::{Diag,DiagCtxtHandle,Diagnostic,Level,MultiSpan,SingleLabelManySpans,Subdiagnostic,msg,};")){
      raw.push("use","rustc_errors","::","{","Diagnostic",",","MultiSpan",",","SingleLabelManySpans",",","Subdiagnostic","}",";");
      group=true;
    }else raw.push(...d.row);
  }
  need(group&&builder,"explicit diagnostic imports");
  const declarations=render([...raw,...pending],new Map());
  const names:Row=[],out:Row=[],imports=[
    'export { DiagMessageAddArgForDiagMessage as DiagMessageAddArg, EagerDiagMessageBuilder } from '+q(ctx.link(fmt))+';',
    'export { Diag } from '+q(provider)+';',
    'export { MultiSpan } from '+q(multi)+';',
    'export type { DiagCtxtHandle, Level } from '+q(origin)+';',
    'export type { Location as Loc } from "@rc2ts/host";',
    'export function msg(inline: string) { return { inline }; }',
  ];
  let current="";
  for(const line of declarations.split("\n")){
    const m=/^import type \{ (.*) \} from ("[^"]+");$/.exec(line);
    if(m){
      const ids=m[1].split(", ");
      const used=ids.map(id=>id.split(" as ").at(-1)!);
      if(used.includes("Diagnostic"))names.push("DiagMessageAddArg","Diag","DiagCtxtHandle","Level","msg","EagerDiagMessageBuilder","Loc");
      names.push(...used);
      const rest=ids.filter(id=>id!=="MultiSpan"&&id!=="Span");
      if(rest.length)imports.push("export type { "+rest.join(", ")+" } from "+m[2]+";");
      if(used.includes("Span"))imports.push('import type { Span as Input } from '+m[2]+';',
        'export type Span = Input & import("@rc2ts/host").Bounds;');
      continue;
    }
    const head=/^export interface (\w+)(?:<.*>)? \{$/.exec(line);
    if(head){
      current=head[1];
      out.push(line.replace("interface","abstract class"));
    }else if(current&&line==="}"){
      const method=methods.get(current);
      if(method){out.push(method);methods.delete(current);}
      out.push(line);current="";
    }else if(current&&/^    \w+: /.test(line)){
      need(line.endsWith(","),"single diagnostic data field");
      out.push("    public abstract "+line.slice(4,-1)+";");
    }else out.push(line);
  }
  need(new Set(names).size===names.length,"distinct imports");
  need(!methods.size&&!current&&names.includes("Loc")&&names.includes("MultiSpan")&&names.includes("Span"),"all diagnostic declarations");
  ctx.provide(s,"imports",imports.join("\n")+"\n");
  return ['import { '+names.join(", ")+' } from '+q(ctx.relative(s,"imports"))+';',...out].join("\n");
}
