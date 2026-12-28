// Extend the declaration renderer with handwritten Subdiagnostic methods
// using MultiSpan and eager, chained named arguments. All other records and
// derive helpers still go through the normal visibility and type checks.
import {bind,read} from "./choice-head";
import type {Owned} from "./diagnostic-builder";
import {diagnosticState} from "./diagnostic-state";
import {definition,distinct} from "./expansion-bridge";
import {binding} from "./flow-bindings";
import {parts,type Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {stringToken} from "./record-code";
import {memberName,recordFields,typeName,variants} from "./record-fields";
import type {Declaration,RecordIndex,RecordScope} from "./record-index";
import {groupEnd} from "./rust";
import {need} from "./traversal-model";

const q=JSON.stringify;
function text(t:Row){
  const s=stringToken(t[0]);
  need(t.length===1&&s!==undefined,"diagnostic string");
  return q(s);
}
function note(s:RecordScope,raw:Row){
  const a=read(raw,`impl Subdiagnostic for @name{
    fn add_to_diag(self,@d:&mut Diag<'_>){
      let mut @m:MultiSpan=self.@span.into();
      if self.@cond&&!self.@span.is_dummy(){
        @m.push_span_label(self.@span,msg!(@@label));
      }
      for @item in &self.@contexts{@m.push_span_context(*@item);}
      let @msg=msg!(@@pattern) @@@args;
      @d.span_note(@m,@msg);
    }
  }`);
  const [name,d,m,span,cond,item,contexts,msg]=["name","d","m","span","cond","item","contexts","msg"].map(k=>memberName(a[k][0]));
  distinct([d,m,item,"msg","self","MultiSpan","Span","EagerDiagMessageBuilder","DiagMessageAddArg","Builder"]);
  const b=binding(s,name,"struct");
  need(b.owner===s,"local diagnostic type");
  const row=s.source().items.get(name)!.row;
  const fields=recordFields(row.slice(row.indexOf("{")+1,-1));
  const ty=(name:string)=>fields.get(name)?.type.join("");
  need(ty(span)==="Span"&&ty(cond)==="bool"&&ty(contexts)==="Vec<Span>","span, condition and contexts");
  let value="msg("+text(a.pattern)+")";
  const args=a.args;
  let i=0;
  for(;args[i]==="."&&args[i+1]==="arg";){
    const end=groupEnd(args,i+2);
    const part=read(args.slice(i,end),".arg(@@key,self.@field)");
    const field=memberName(part.field[0]);
    need(["bool","i32","u64","&'staticstr","String"].includes(ty(field)??""),"unverified IntoDiagArg "+field);
    value=(i?"Builder":"DiagMessageAddArg")+".arg("+value+", "+text(part.key)+", self."+field+")";
    i=end;
  }
  need(i&&args.slice(i).join("")===".format()","finished message");
  return `export const ${name} = {
    add_to_diag(self: ${name}, ${d}: Diag<unknown>) {
        let ${m}: MultiSpan = MultiSpan.from(self.${span});
        if (self.${cond} && !Span.is_dummy(self.${span})) {
            ${m}.push_span_label(self.${span}, msg(${text(a.label)}));
        }
        for (let ${item} of self.${contexts}) {
            ${m}.push_span_context(${item});
        }
        let $${msg} = EagerDiagMessageBuilder.format(
            ${value}
        );
        ${d}.span_note(${m}, $${msg});
    }
};`;
}

// An exhaustive unit or unary enum match converts borrowed string literals
// to the same primitive representation used by DiagArgMap.
function display(ctx:RecordIndex,raw:Row){
  const s=ctx.scope;
  const a=read(raw,`impl rustc_errors::IntoDiagArg for @name{
    fn full_string(self)->DiagArgValue{
      DiagArgValue::Str(Cow::Borrowed(match self{@@@arms}))
    }
  }`);
  const name=typeName(a.name[0]),owner=binding(s,name,"enum").owner;
  definition(s,"rustc_errors::IntoDiagArg","trait","rustc_error_messages");
  const d=owner.source().items.get(name)!;
  need(d.row[d.start+2]==="{","nongeneric input enum");
  const defs=variants(d.row.slice(d.start+3,-1));
  const arms=new Map<string,Map<string,string>>();
  for(const row of parts(a.arms)){
    const p=bind(row,"@name::@tag=>@@value",a)??read(row,"@name::@tag(Mutability::@choice)=>@@value",a);
    const tag=typeName(p.tag[0]),choice=p.choice?.[0]??"";
    const v=defs.get(tag);
    need(v&&!v.fields&&(!choice?!v.tuple:v.tuple?.length===1&&v.tuple[0].join("")==="hir::Mutability"),"unsupported diagnostic variant");
    let values=arms.get(tag);
    if(!values)arms.set(tag,values=new Map());
    need(!values.has(choice),"duplicate variant");
    values.set(choice,text(p.value));
  }
  const mut=definition(s,"Mutability","enum","rustc_ast_ir");
  need(owner.find(["hir","Mutability"])?.owner.id===mut.id,"nested Mutability");
  signature(mut,"pub enum Mutability{Not,Mut,}");
  need(ctx.load(mut)?.includes("export enum Mutability "),"translated Mutability");
  const spec=ctx.link(mut);
  const cases:Row=[],fields:Row=[];
  for(const tag of defs.keys()){
    const v=arms.get(tag);
    need(v,"incomplete diagnostic conversion");
    const single=v.get("");
    if(!single)need(v.get("Not")&&v.get("Mut")&&v.size===2,"incomplete nested variants");
    fields.push("{tag:"+q(tag)+(single?"":";data:Mutability")+"}");
    const label="            case "+q(tag)+":";
    if(single)cases.push(label+" return Cow.Borrowed("+single+");");
    else cases.push(label,'                if ("data" in self) {',
      ...[...v].map(([member,value])=>"                    if (self.data === Mutability."+member+") return Cow.Borrowed("+value+");"),
      "                }","                break;");
  }
  const inputs=ctx.inputs(owner,'import type { Mutability } from '+q(spec)+';\nexport type '+name+' = '+fields.join(" | ")+';\n');
  const path=ctx.relative(owner);
  return {name,spec,inputs:path.slice(0,path.lastIndexOf("/")+1)+inputs.slice(2),code:`export const IntoDiagArgFor${name} = {
    full_string(self: ${name}): DiagArgValue {
        switch (self.tag) {
${cases.join("\n")}
        }
        throw TypeError("invalid ${name}");
    }
};`};
}

export function noteModule(ctx:RecordIndex,rows:Declaration[],comments:Map<Declaration,Row>,pending:Row,impls:Declaration[],
    render:(row:Row,classes:ReadonlyMap<string,Owned>)=>string){
  const s=ctx.scope;
  const notes=impls.filter(i=>i.row[1]==="Subdiagnostic");
  const displayImpls=impls.filter(i=>i.row[1]==="rustc_errors"&&i.row[3]==="IntoDiagArg");
  if(notes.length===0||notes.length+displayImpls.length!==impls.length||displayImpls.length!==1)return;
  const owner=definition(s,"Diag","struct","rustc_errors::diagnostic");
  definition(s,"Subdiagnostic","trait",owner.id);
  signature(owner,"pub trait Subdiagnostic{fn add_to_diag(self,diag:&mut Diag<'_>);}");
  const formatter=definition(s,"DiagMessageAddArg","trait","rustc_errors::formatting");
  need(ctx.load(formatter)?.includes("export class DiagMessageAddArgForDiagMessage "),"translated message builder");
  const messages=definition(s,"MultiSpan","struct","rustc_error_messages");
  definition(s,"DiagArgValue","enum",messages.id);
  signature(messages,"pub enum DiagArgValue{Str(Cow<'static,str>),Number(i32),StrListSepByAnd(Vec<Cow<'static,str>>),}");
  const span=definition(s,"Span","struct","rustc_span::span_encoding");
  signature(span,`pub fn is_dummy(self)->bool{match self.kind(){
    SpanKind::InlineCtxt(span)=>span.lo==0&&span.len==0,
    SpanKind::InlineParent(span)=>span.lo==0&&span.len==0,
    SpanKind::InlinePair(span)=>span.lo==0&&span.len==0,
    SpanKind::Interned(span)=>span.data().is_dummy(),
  }}`);
  signature(span.parent?.(),"pub fn is_dummy(self)->bool{self.lo.0==0&&self.hi.0==0}");
  const mac=s.macro(["msg"]);
  need(mac?.owner.id==="rustc_macros"&&mac.name==="msg"&&s.find(["Cow"])?.owner.id==="alloc::borrow","message and borrow origins");
  signature(mac.owner,"#[proc_macro] pub fn msg(input:TokenStream)->TokenStream{diagnostics::msg_macro(input)}");
  signature(mac.owner.child("diagnostics")?.child("message"),"quote!{rustc_errors::DiagMessage::Inline(std::borrow::Cow::Borrowed(#message))}");
  const {multi,provider}=diagnosticState({...ctx,scope:owner});
  const fmt=ctx.link(formatter);
  const print=display(ctx,displayImpls[0].row);
  const raw:Row=[],added=new Map<string,string>();
  const paths=new Map([
    ["use std::borrow::Cow;",[]],
    ["use rustc_errors::formatting::DiagMessageAddArg;",[]],
    ["use rustc_errors::{Diag,DiagArgValue,MultiSpan,Subdiagnostic,msg};",["use","rustc_errors","::","Subdiagnostic",";"]],
    ["use rustc_middle::ty::{Mutability,Ty};",["use","rustc_middle","::","ty","::","Ty",";"]]
  ]);
  for(const d of rows){
    const line=d.row,kind=line[d.start];
    if(kind==="impl"){
      if(notes.includes(d)){
        const name=typeName(line[3]);
        need(!added.has(name),"duplicate subdiagnostic");
        added.set(name,[...comments.get(d)!,note(s,line)].join("\n"));
      }
      continue;
    }
    raw.push(...comments.get(d)!);
    let done=false;
    if(kind==="use")for(const [pattern,kept] of paths)if(bind(line,pattern)){
      raw.push(...kept);paths.delete(pattern);done=true;break;
    }
    if(!done)raw.push(...line);
  }
  need(!paths.size,"unresolved message input");
  const rendered=render([...raw,...pending],new Map());
  const types:Row=[],body:Row=[],imports=[
    'export { Cow } from "@rc2ts/host";',
    'export { DiagMessageAddArgForDiagMessage as DiagMessageAddArg, DiagMessageAddArgForEagerDiagMessageBuilder as Builder, EagerDiagMessageBuilder } from '+q(fmt)+';',
    'export { Diag } from '+q(provider)+';',
    'export { MultiSpan } from '+q(multi)+';',
    'export type DiagArgValue = string;',
    'export function msg(inline:string) { return { inline }; }',
    'export { Mutability } from '+q(print.spec)+';',
    'export type { '+print.name+' } from '+q(print.inputs)+';',
    'import { Span as Range } from "@rc2ts/lexer";',
    'export const Span = Range;',
  ];
  let found=false,after="";
  for(const line of rendered.split("\n")){
    const m=/^import type \{ (.*) \} from ("[^"]+");$/.exec(line);
    if(m){
      const names=m[1].split(", ").map(n=>n.split(" as ").at(-1)!);
      types.push(...names);
      const remaining=m[1].split(", ").filter(n=>n!==print.name&&n!=="Span");
      if(remaining.length)imports.push("export type { "+remaining.join(", ")+" } from "+m[2]+";");
      if(names.includes("Span")){
        imports.push('import type { Span as Input } from '+m[2]+';','export type Span = Input & Range;');
        found=true;
      }
      continue;
    }
    body.push(line);
    if(after&&line==="}"){
      body.push("",added.get(after)!);added.delete(after);after="";
    }
    const head=/^export interface (\w+) \{$/.exec(line);
    if(head&&added.has(head[1]))after=head[1];
  }
  const names=["Cow","DiagMessageAddArg","Builder","EagerDiagMessageBuilder","Diag","DiagArgValue","MultiSpan","msg","Mutability",...types];
  need(found&&types.includes(print.name)&&!added.size&&new Set(names).size===names.length,"diagnostic type binding");
  ctx.provide(s,"imports",imports.join("\n")+"\n");
  return ['import { '+names.join(", ")+' } from '+q(ctx.relative(s,"imports"))+';',...body,
    ...comments.get(displayImpls[0])!,print.code,""].join("\n");
}
