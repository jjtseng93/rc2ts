// Private Rust tests are named invocations inside the direct-entry guard.
// Imports do not run them, and every test retains its own lexical scope.
import {ensure} from "./body-inputs";
import {parseTable} from "./enum-parse-table";
import {metadataAttribute} from "./item-attributes";
import type {Row} from "./item-syntax";
import {stringToken} from "./record-code";
import {typeName} from "./record-fields";
import {attributes,type RecordIndex} from "./record-index";
import {shape,type Capture} from "./record-repetitions";
import {groupEnd} from "./rust";

function testBody(t:Row,n:Capture){
  const start=shape(t.slice(0,7),"let @local = @name::from_str(",{name:n.name});
  if(start&&t.length>9){
    const v=typeName(start.local),text=stringToken(t[7]);
    ensure(text!==undefined&&t[8]===")"&&t[9]===";"&&v!==n.name&&v!==n.error,"invalid parse test");
    const lines=["let "+v+" = "+n.name+".from_str("+JSON.stringify(text)+");"];
    const rest=t.slice(10),last=rest.length-3;
    const literal=rest[last]&&stringToken(rest[last]);
    if(literal!==undefined&&shape(rest.toSpliced(last,1,"literal"),
      "assert!(@local.is_ok() && @local.unwrap().@text() == literal);",{local:v,text:n.text})){
      lines.push("assert("+v+".is_ok() && "+v+".unwrap()."+n.text+"() === "+JSON.stringify(literal)+");");
      return {kind:"ok",lines};
    }
    ensure(shape(rest,"assert_matches!(@local,Err(@error::@unknown));",{local:v,error:n.error,unknown:n.unknown}),
      "unsupported parse assertion");
    lines.push("assert_matches("+v+", Err("+n.error+"."+n.unknown+"));");
    return {kind:"err",lines};
  }
  const m=shape(t,`let @source = @name::@all;
    let mut @sorted = @source.to_vec(); @sorted.sort_unstable(); assert_eq!(@source,@sorted);`,{name:n.name,all:n.all});
  ensure(m&&m.source!==m.sorted,"expected a sorted slice assertion");
  const a=typeName(m.source),b=typeName(m.sorted);
  return {kind:"sort",lines:["const "+a+" = "+n.name+"."+n.all+";","let "+b+" = "+a+".slice();",
    b+".sort((a, b) => partial_cmp(a, b)!);","assert_eq("+a+", "+b+", eq);"]};
}

export function enumParseTests(tokens:Row,ctx:RecordIndex){
  const {scope}=ctx,t=tokens.filter(x=>!x.startsWith("//"));
  const first=t.indexOf("#");
  ensure(first>0&&shape(t.slice(0,first),"use std::assert_matches;use std::str::FromStr;use super::*;")&&
    scope.find(["assert_matches"])?.external==="core::macros::assert_matches"&&
    scope.find(["FromStr"])?.external==="core::str::traits::FromStr"&&
    ["assert","assert_eq","Err"].every(k=>scope.prelude(k)),"unverified parse imports");
  const at=t.indexOf("from_str");
  ensure(at>1,"missing parse method");
  const name=typeName(t[at-2]),b=scope.find([name]);
  ensure(b&&b.owner===scope.parent?.()&&b.owner.local&&b.name===name,"expected parent enum");
  const {n,err,spec,ts}=parseTable(ctx,b),error=scope.find([n.error]);
  ensure(error&&error.owner===err.owner&&error.name===err.name,"unverified parse error import");
  const suite:Row=[],tested=new Set<string>(),kinds=new Set<string>();
  const imports=["assert_matches","assert","Err","assert_eq","eq","partial_cmp",name,n.error];
  for(let i=first;i<t.length;){
    const {attrs,end}=attributes(t,i),sig=shape(t.slice(end,end+5),"fn @test() {");
    ensure(sig&&attrs.filter(a=>a.join("")==="test").length===1&&attrs.every(a=>a.join("")==="test"||metadataAttribute(a))&&
      !tested.has(sig.test)&&!imports.includes(sig.test),"expected unique test");
    tested.add(sig.test);
    const stop=groupEnd(t,end+4),body=t.slice(end+5,stop-1);
    ensure(!body.some((x,j)=>x==="let"&&imports.includes(body[j+1]==="mut"?body[j+2]:body[j+1])),"shadowed parse helper");
    const {kind,lines}=testBody(body,n);
    kinds.add(kind);
    suite.push("    (function "+typeName(sig.test)+"() {",...lines.map(line=>"        "+line),"    })();","");
    i=stop;
  }
  ensure(kinds.size===3,"expected parse, error and comparison tests");
  const path=ctx.relative(b.owner,"lookup");
  ctx.provide(b.owner,"lookup",ts);
  const comments=tokens.filter(x=>x.startsWith("//")).map(x=>x.replace(/[\r\u2028\u2029]/g,"$&//"));
  return [...comments,'import { assert_matches, assert, Err, assert_slice_eq as assert_eq } from "@rc2ts/collections";',
    "import { "+name+", partial_cmp, eq } from "+JSON.stringify(path)+";",
    "import { "+n.error+" } from "+JSON.stringify(spec)+";","","if (import.meta.main) {",...suite.slice(0,-1),"}",""].join("\n");
}
