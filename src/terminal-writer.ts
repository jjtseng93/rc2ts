// Cell-backed column counters have module lifetime. Each Bun worker has
// independent module state. Vec<u8> writes cannot fail, but a supplied
// formatter can, so propagate errors through all three dispatch levels.
import {ident} from "./byte-scans";
import type {Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {indent} from "./record-code";
import {requireShape,type Capture} from "./record-repetitions";
import {rustTokens,tsName} from "./rust";
import {ensure} from "./sequence-expr";
import {terminalArms} from "./terminal-arms";
import {terminalInputs} from "./terminal-inputs";
import {terminalModule} from "./terminal-module";
import {terminalParser} from "./terminal-parser";
import {parserTests} from "./terminal-parser-tests";
import {writerTests} from "./terminal-writer-tests";
import {wrapColumns} from "./terminal-wrap";
import type {ResolveUse} from "./use";

export function terminalWriter(tokens:Row,resolver:ResolveUse){
  const moduleEntry=terminalModule(tokens,resolver);if(moduleEntry)return moduleEntry;
  const parsed=terminalParser(tokens,resolver);if(parsed)return parsed;
  const tests=parserTests(tokens,resolver);if(tests)return tests;
  const writerSuite=writerTests(tokens,resolver);if(writerSuite)return writerSuite;
  if(!resolver.recordIndex||!["thread_local","anstyle","write_all","char_indices"].every(t=>tokens.includes(t)))return;
  // Attach leading notes to their owner. Keep comments inside a rewritten
  // expression together immediately before the enclosing function.
  const comments=new Map<string,Row>();
  let pending:Row=[],owner="";
  for(let i=0;i<tokens.length;i++){
    const t=tokens[i];
    if(t.startsWith("//")){pending.push(t);continue;}
    if(t==="pub"||t==="("&&tokens[i-1]==="pub"||t==="crate"||t===")"&&tokens[i-1]==="crate")continue;
    if(t==="fn"||t==="static")owner=tokens[i+1];
    if(pending.length){comments.set(owner,[...(comments.get(owner)??[]),...pending]);pending=[];}
  }
  const c=new MethodSyntax(tokens.filter(t=>!t.startsWith("//")));
  if(!c.accept(...rustTokens("use std::cell::Cell;use std::io::{self,Write};use anstyle::{AnsiColor,Effects,Style};use crate::")))return;
  ensure(resolver.standardPrelude?.([],["write","Ok","Vec","Some","None","Option","Fn","thread_local","writeln","format","unreachable"],[]));
  const module=ident(c);c.need("::","{");const stream=ident(c);c.need(",");const tree=ident(c);c.need("}",";");
  const api=terminalInputs(resolver.recordIndex(),module,stream,tree);
  const lines=[
    'import { Cell, Vec, u8, str, usize, io, trim_start, is_whitespace, writeln, Ok, Some, None, Option, AnsiColor, Effects, Style, write } from "@rc2ts/term";',
    'import type { '+stream+', '+tree+' } from '+JSON.stringify(api.spec)+';',""];
  function need(s:string){c.need(...rustTokens(s));}
  c.need("const");const id=ident(c);c.need(":","usize","=");
  const n=c.take();ensure(/^[1-9]\d*$/.test(n)&&Number.isSafeInteger(+n));
  need(";thread_local!{");
  function counter(initial:string){
    c.need("static");const name=ident(c);
    need(":Cell<usize> =const{Cell::new("+initial+")};");return name;
  }
  const cursor=counter("0"),width=counter(id);c.need("}");
  lines.push("const "+id+": usize = "+n+";","const "+cursor+" = new Cell(0);",
    "export const "+width+" = new Cell("+id+");","");
  const v:Capture={stream,tree,cursor,width};
  function header(key:string,params:string,returns=true){
    c.need("fn");const name=ident(c);ensure(!v[key]||v[key]===name);v[key]=name;
    requireShape(c.group("("),params,v);
    if(returns)need("->io::Result<()>");
    return c.group("{");
  }
  const buf="@buf:&mut Vec<u8>,",formatter="@fmt:Option<&(dyn Fn(&str,&mut Vec<u8>)->io::Result<()>+'static)>,";
  const common=buf+"@def:Option<Style>,@indent:usize,"+formatter;
  need("pub(crate)");
  requireShape(header("entry","@input:&@stream<'_>,"+buf+formatter),
    String.raw`@walk(@input,@buf,None,0,@fmt)?;@buf.write_all(b"\n")`,v);
  requireShape(header("walk","@stream(@input):&@stream<'_>,"+common),
    "for @tt in @input{@visit(@tt,@buf,@def,@indent,@fmt)?;} Ok(())",v);
  const body=new MethodSyntax(header("visit","@tt:&@tree<'_>,"+common));
  body.need("match",v.tt);const cases=body.group("{");body.need("Ok","(","(",")",")");body.done();
  const open=header("open",buf+"@style:Option<Style>");
  const close=header("close",buf+"@style:Option<Style>");
  requireShape(header("reset","",false),"@cursor.set(0);",v);
  const wrap=header("wrap",buf+"@text:&str,@indent:usize,@url:Option<&str>,@style:Option<Style>,");
  c.done();
  const args=v.input+": "+stream+", "+v.buf+": Vec<u8>, ";
  const format=v.fmt+": Option<(text: str, buf: Vec<u8>) => io.Result>";
  const def=tsName(v.def),tail=def+": Option<Style>, "+v.indent+": usize, "+format+"): io.Result {";
  lines.push("export function "+v.entry+"("+args+format+"): io.Result {",
    "    const $r = "+v.walk+"("+v.input+", "+v.buf+", None, 0, "+v.fmt+");",
    '    return $r.ok ? '+v.buf+'.write_all("\\n") : $r;',"}","",
    "function "+v.walk+"("+args+tail,"    for (const "+v.tt+" of "+v.input+") {",
    "        const $r = "+v.visit+"("+[v.tt,v.buf,def,v.indent,v.fmt].join(", ")+");",
    "        if (!$r.ok) return $r;","    }","    return Ok(undefined);","}","",
    "function "+v.visit+"("+v.tt+": "+tree+", "+v.buf+": Vec<u8>, "+tail,
    "    switch ("+v.tt+".kind) {",indent(indent(terminalArms(api,cases,v))),"    }","    return Ok(undefined);","}","");
  for(const [row,fn,reset] of [[open,v.open,false],[close,v.close,true]] as const){
    requireShape(row,'if let Some(@style)=&@style{write!(@buf,"{'+v.style+(reset?":#":"")+'}")?;} Ok(())',v);
    lines.push("function "+fn+"("+v.buf+": Vec<u8>, "+v.style+": Option<Style>): io.Result {",
      "    if ("+v.style+" !== None) return "+v.buf+".write_all("+v.style+"."+(reset?"render_reset":"render")+"());",
      "    return Ok(undefined);","}","");
  }
  lines.push("function "+v.reset+"() { "+cursor+".set(0); }","",wrapColumns(wrap,v),"");
  const out:Row=[...(comments.get("")??[])];
  for(const line of lines.join("\n").split("\n")){
    const name=/^(?:export )?(?:function|const) (\w+)/u.exec(line)?.[1];
    if(name)out.push(...comments.get(name)??[]);
    out.push(line);
  }
  return [...out,...pending].join("\n");
}
