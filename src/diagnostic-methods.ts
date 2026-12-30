import {dependencyDiagnostics} from "./diagnostic-deps";
import {derivedReports} from "./diagnostic-reports";
import {labelModule} from "./diagnostic-labels";
import {wrappedDiagnostics} from "./diagnostic-wrappers";
import {noteModule} from "./diagnostic-notes";
import {builderModule,type Owned} from "./diagnostic-builder";
// Keep ordinary derived data in the declaration translator. A hand-written
// diagnostic can additionally own a callback taking a temporary Diag borrow.
// The borrow's lifetime is chosen by the caller of the method.
import {diagnosticState} from "./diagnostic-state";
import {binding} from "./flow-bindings";
import {parametersAt,parts,type Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {MethodSyntax} from "./method-syntax";
import {members,method} from "./receiver-types";
import {indent,stringToken} from "./record-code";
import {recordFields,typeName} from "./record-fields";
import {declaration,type Declaration,type RecordIndex} from "./record-index";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {itemEnd} from "./rust";
import {need} from "./traversal-model";
import {statements} from "./visitor-syntax";

function callbackRecord(d:Declaration,m:Declaration,a:Capture){
  const {row,start}=d,open=row.indexOf("{",start);
  need(d.vis&&!d.attrs.length&&open>0,"owned diagnostic record");
  const bounds=parametersAt(row,start+2);
  need(bounds.end===open&&bounds.params.length===1,"owned callback");
  requireShape(bounds.params[0],"@generic:FnOnce(&mut Diag<'_>)",a);
  const fields=recordFields(row.slice(open+1,-1)),params:Row=[];
  const callbacks=new Set<string>(),spans=new Set<string>();
  for(const [key,f] of fields){
    need(f.vis&&!f.initial&&f.type.length===1,"diagnostic input");
    const ty=f.type[0];
    if(ty===a.generic)callbacks.add(key);
    else{need(ty==="Span","borrowed span");spans.add(key);}
    params.push("public "+typeName(key)+": "+ty);
  }
  need(callbacks.size&&spans.size,"span and callback inputs");
  const fn=method(m);
  need(fn?.body&&fn.receiver==="value"&&!fn.generics.length&&!fn.predicates.length&&!m.vis&&
    m.attrs.every(attr=>attr.join("")==="track_caller"),"owned diagnostic method");
  requireShape(m.row.slice(m.start,m.row.indexOf("{")),"fn into_diag(self,@cx:DiagCtxtHandle<'@life>,@level:Level)->Diag<'@life>",a);
  const steps=[...statements(fn.body)];
  need(steps.length>=4&&steps.every((v,i)=>!v.block&&v.tail===(i===steps.length-1)),"diagnostic operations");
  const bind=new MethodSyntax(steps[0].head);
  bind.need("let","Self");
  const names=parts(bind.group("{")).map(k=>{need(k.length===1&&fields.has(k[0]),"record binding");return k[0];});
  bind.need("=","self");bind.done();
  need(names.length===fields.size&&new Set(names).size===fields.size,"record destructuring");
  const make=new MethodSyntax(steps[1].head);
  make.need("let","mut");
  const local=typeName(make.take());
  const used=[...names,local,a.cx,a.level,"Diag","$at"];
  need(new Set(used).size===used.length,"diagnostic shadowing");
  make.need("=","Diag","::","new");
  const args=parts(make.group("("));
  need(args.length===3&&args[0].join("")===a.cx&&args[1].join("")===a.level,"diagnostic arguments");
  function literal(row:Row){
    const value=stringToken(row[0]);
    need(row.length===1&&value!==undefined,"diagnostic message");
    return JSON.stringify(value);
  }
  const lines=["let { "+names.join(", ")+" } = this;",
    "let "+local+" = Diag.new("+a.cx+", "+a.level+", "+literal(args[2])+", $at)"];
  while(make.accept(".")){
    make.need("with_span_label");
    const pair=parts(make.group("("));
    need(pair.length===2&&pair[0].length===1&&spans.has(pair[0][0]),"diagnostic span");
    lines.push("    .with_span_label("+pair[0][0]+", "+literal(pair[1])+")");
  }
  make.done();
  need(lines.length>2,"missing span label");
  lines[lines.length-1]+=";";
  for(const step of steps.slice(2,-1)){
    const call=shape(step.head,"@cb(&mut @dst)",{dst:local});
    need(call&&callbacks.delete(call.cb),"consumed callback");
    lines.push(call.cb+"("+local+");");
  }
  need(!callbacks.size&&steps.at(-1)!.head.join("")===local,"diagnostic return");
  lines.push("return "+local+";");
  const life="$"+a.life;
  return ["export class "+a.name+"<"+a.generic+" extends (diag: Diag<unknown>) => void> {",
    "    constructor("+params.join(", ")+") {}",
    "    into_diag<"+life+">("+a.cx+": DiagCtxtHandle<"+life+">, "+a.level+": Level, $at: Loc): Diag<"+life+"> {",
    indent(indent(lines.join("\n"))),"    }","}"].join("\n");
}

export function diagnosticMethods(tokens:Row,index:()=>RecordIndex,derive:import("./use").ResolveUse["isDerive"],render:(row:Row,classes:ReadonlyMap<string,Owned>)=>string){
  if(tokens.includes("with_primary_message")&&tokens.includes("format_diag_message"))return wrappedDiagnostics(tokens,index,derive);
  const note=tokens.includes("add_to_diag")&&tokens.includes("DiagMessageAddArg");
  if(!note&&!["Diagnostic","into_diag","derive"].every(t=>tokens.includes(t)))return;
  const callback=tokens.includes("FnOnce")&&tokens.includes("with_span_label");
  if(!note&&!callback&&tokens.includes("add_to_diag")){
    const reports=derivedReports(tokens,index);
    if(reports)return reports;
  }
  if(!note&&!callback&&!(tokens.includes("track_caller")&&tokens.includes("msg")&&tokens.includes("Diag")))return;
  const rows:Declaration[]=[],comments=new Map<Declaration,Row>();
  let pending:Row=[];
  for(let i=0;i<tokens.length;){
    if(tokens[i].startsWith("//")){pending.push(tokens[i++]);continue;}
    const j=itemEnd(tokens,i);
    need(j>i,"diagnostic declaration");
    const entry=declaration(tokens.slice(i,j));
    rows.push(entry);comments.set(entry,pending);pending=[];i=j;
  }
  const impls=rows.filter(e=>e.row[e.start]==="impl");
  if(!impls.length)return;
  const ctx=index(),s=ctx.scope;
  if(tokens.includes("env")&&tokens.includes("into_diag"))return dependencyDiagnostics(ctx,rows,comments,pending,impls,render);
  if(note&&tokens.includes("with_span_labels"))return labelModule(ctx,rows,comments,pending,impls,render);
  if(note)return noteModule(ctx,rows,comments,pending,impls,render);
  if(!callback)return builderModule(ctx,rows,comments,pending,impls,render);
  const owner=binding(s,"Diag","struct").owner;
  need(binding(s,"Diagnostic","trait").owner===owner&&binding(s,"Level","enum").owner===binding(s,"DiagCtxtHandle","struct").owner,
    "diagnostic runtime origins");
  signature(owner,"pub trait Diagnostic<'a>{#[must_use] #[track_caller] fn into_diag(self,dcx:DiagCtxtHandle<'a>,level:Level)->Diag<'a>;}");
  const classes=new Map<string,string>();
  for(const e of impls){
    const a:Capture=Object.create(null),i=e.row.indexOf("{");
    if(!shape(e.row.slice(e.start,i),"impl<'@life,@generic:FnOnce(&mut Diag<'_>)> Diagnostic<'@life> for @name<@generic>",a))return;
    const record=rows.find(d=>d.row[d.start]==="struct"&&d.row[d.start+1]===a.name);
    const [m,...rest]=members(e.row,i);
    need(record&&!classes.has(a.name)&&!e.attrs.length&&!e.vis&&m&&!rest.length,"diagnostic impl members");
    classes.set(a.name,callbackRecord(record,m,a));
  }
  const tail:Row=[],globs:Row=[];
  const runtime=["Diag","DiagCtxtHandle","Level"],order:Row=[];
  for(const d of rows){
    tail.push(...comments.get(d)!);
    const kind=d.row[d.start];
    if(kind==="impl")continue;
    if(kind==="use"&&d.row.at(-2)==="*"&&!order.length)globs.push(d.row.slice(1,-2).join(""));
    if(kind==="use"&&d.row.some(w=>runtime.includes(w))){
      const open=d.row.indexOf("{");
      requireShape(d.row.slice(0,open),"use rustc_errors::",{});
      const names=parts(d.row.slice(open+1,-2)).map(t=>{need(t.length===1,"direct use");return t[0];});
      order.push(...names);
      const pure=names.filter(k=>!runtime.includes(k));
      if(pure.length)tail.push(...d.row.slice(0,open+1),...pure.flatMap(k=>[k,","]),"}",";");
    }else tail.push(...d.row);
  }
  need(runtime.every(n=>order.includes(n)),"runtime imports");
  const declarations=render([...tail,...pending],classes),out:Row=[],types:Row=[],names:Row=[],first:Row=[];
  for(const line of declarations.split("\n")){
    const match=/^import type \{ ([^{}]+) \} from "([^"]+)";$/.exec(line);
    if(match){
      const ids=match[1].split(", ").map(k=>k.split(" as ").at(-1)!);
      if(globs.some(g=>match[2].startsWith(g)))first.push(...ids);
      names.push(...ids);
      types.push(line.replace(/^import /,"export "));
    }else out.push(line);
  }
  order.unshift(...first);
  names.push(...runtime,"Loc");
  need(new Set(names).size===names.length,"diagnostic name collision");
  const {origin,provider}=diagnosticState(ctx);
  types.push('export {Diag} from '+JSON.stringify(provider)+';',
    'export type {DiagCtxtHandle,Level} from '+JSON.stringify(origin)+';',
    'export type {Location as Loc} from "@rc2ts/host";','');
  ctx.provide(s,"imports",types.join("\n"));
  const ids=[...order,...names.filter(k=>!order.includes(k))];
  return 'import { '+ids.join(", ")+' } from '+JSON.stringify(ctx.relative(s,"imports"))+';\n'+out.join("\n");
}
