import {lookPredicate} from "./lookahead";
import {resolve} from "node:path";
import {item,parts,top} from "./fragment";
import {moduleIndex,modulePath} from "./modules";
import {groupEnd,rustTokens} from "./rust";
import {unitEnum} from "./unit-enum";
import {checkSimilarity} from "./similarity";

type Tokens=string[];
function check(ok:unknown,t:Tokens):asserts ok {
  if(!ok) throw SyntaxError("不支援的路徑語法 "+t.slice(0,35).join(" "));
}

function ty(t:Tokens) {
  return t.join("").replace(/^PResult<'a,(.*)>$/,"$1")
    .replace(/^&mutOption<(.*)>$/,"Ref<Option<$1>>").replaceAll(/&(?:mut)?/g,"")
    .replace(/^bool$/,"boolean").replace(/^\(\)$/,"void").replace(/^Self$/,"Parser");
}
function parameter(t:Tokens) {
  check(t[1]===":",t);
  return (t[0]==="this"?"parser":t[0])+": "+ty(t.slice(2));
}

function expr(t:Tokens):string {
  const raw=t.join("");
  const predicate=lookPredicate(t);
  if(predicate) return predicate;
  if(raw==="Ok(())") return "";
  if(raw==="None") return "null";
  if(raw==="&mutNone") return "new Ref(null)";
  if(raw==="ThinVec::new()") return "[]";
  if(t[0]==="&") return expr(t.slice(t[1]==="mut"?2:1));
  if(t.at(-1)==="?") return expr(t.slice(0,-1));
  if(t[0]==="|") {
    const end=t.indexOf("|",1),param=t.slice(1,end);
    check(end>1,param);
    if(t[end+1]!=="{") return param[0]+" => "+expr(t.slice(end+1));
    return "("+parameter(param)+") => {\n"+lines(t.slice(end+2,-1),true).map(l=>"    "+l).join("\n")+"\n}";
  }
  for(const op of ["||","&&","==","!="]) {
    const i=top(t,op);
    if(i<t.length) {
      const left=expr(t.slice(0,i));
      return left+(left==="parser.token"?".kind":"")+" "+(op.endsWith("=")?op+"=":op)+" "+expr(t.slice(i+1));
    }
  }
  if(t[0]==="!") return "!"+expr(t.slice(1));
  if(t[0]==="matches") {
    const [key,options]=parts(t.slice(3,-1));
    const keys=parts(options,"|").map(p=>expr(p));
    return keys.map(v=>expr(key)+" === "+v).join(" || ");
  }
  if(t[0]==="exp" && t[1]==="!") return "exp."+t[3];
  if(t[0]==="token" && t[1]==="::" && t.length===3) return "K."+t[2];
  if(raw==="self.token.span.ctxt()") return "Span.ctxt(self.token.span)";
  const ctxt=/^(\w+)\.shrink_to_lo\(\)\.with_ctxt\((\w+)\)$/.exec(raw);
  if(ctxt) return "Span.with_ctxt(Span.shrink_to_lo("+ctxt[1]+"), "+ctxt[2]+")";
  const diag=/^self\.dcx\(\)\.emit_err\((\w+)\{span:([\w.]+)\}\)$/.exec(raw);
  if(diag) return "self.psess.diagnostics.push("+diag[1]+"("+diag[2]+"))";
  if(t[0]==="Path" && t[1]==="{") {
    const fields=parts(t.slice(2,-1));
    check(fields.length===2 && fields[0][0]==="segments" && fields[1][0]==="span",t);
    return "new Path("+expr(fields[1].slice(2))+", "+expr(fields[0])+")";
  }
  const at=top(t,"(");
  if(at<t.length) {
    check(groupEnd(t,at)===t.length,t);
    return expr(t.slice(0,at))+"("+parts(t.slice(at+1,-1)).map(expr).join(", ")+")";
  }
  check(t.length && t.every(s=>/^(?:\w+|::|\.)$/.test(s)),t);
  return raw.replaceAll("::",".").replace(/^this\./,"parser.");
}

function lines(t:Tokens,tail:boolean):string[] {
  const out:string[]=[];
  for(let i=0;i<t.length;) {
    if(t[i]==="loop" || t[i]==="if") {
      const open=top(t,"{",i),end=groupEnd(t,open),other=t[end]==="else";
      let cond=t.slice(i+1,open);
      if(cond[0]==="let") {
        const and=top(cond,"&&");
        check(cond.slice(0,6).join("")==="letSome(ident)=" && and<cond.length,cond);
        out.push("let ident = "+expr(cond.slice(6,and))+";");
        cond=["ident","!=","None",...cond.slice(and)];
      }
      out.push(t[i]==="loop"?"for (;;) {":"if ("+expr(cond)+") {",
        ...lines(t.slice(open+1,end-1),other&&tail).map(l=>"    "+l));
      if(other) {
        i=groupEnd(t,end+1);
        out.push("} else {",...lines(t.slice(end+2,i-1),tail).map(l=>"    "+l));
      } else i=end;
      out.push("}");
      continue;
    }
    const end=top(t,";",i),stmt=t.slice(i,end);
    if(stmt[0]==="let") {
      const name=stmt[stmt[1]==="mut"?2:1],value=expr(stmt.slice(top(stmt,"=")+1));
      const decl=value==="null"?"new Ref<Option<Span>>(null)":value==="[]"?"[] as ThinVec<PathSegment>":value;
      out.push(...("let "+name+" = "+decl+";").split("\n"));
    } else if(stmt[0]==="Ok" && stmt[2]==="if") {
      const open=top(stmt,"{",3),end=groupEnd(stmt,open);
      check(end===open+2 && stmt[end]==="else",stmt);
      out.push("if ("+expr(stmt.slice(3,open))+") unsupported();",
        "return Ok("+expr(stmt.slice(end+2,groupEnd(stmt,end+1)-1))+");");
    } else {
      const ret=stmt[0]==="return";
      out.push(((tail && end===t.length || ret?"return ":"")+expr(ret?stmt.slice(1):stmt)).trim()+";");
    }
    i=end+1;
  }
  return out;
}

function project(name:string,t:Tokens) {
  if(name==="parse_path_inner") {
    const start=top(t,"lo")-1;
    check(t[start]==="let",t);
    return t.slice(start);
  }
  if(name==="parse_path_segments_with_path_span") {
    // No angle bracket recovery or single-colon typo suggestions on this path.
    const body=t.slice(2,-1),first=top(body,"if"),end=groupEnd(body,top(body,"{",first));
    check(body[first+1]==="style" && body[first+3]==="has_generic_ambiguity",body);
    const open=top(body,"{",end),recovery=top(body,"{",open+1);
    check(body[open+1]==="if" && body[open+4]==="may_recover",body.slice(open));
    return ["loop","{",...body.slice(0,first),...body.slice(end,open+1),...body.slice(groupEnd(body,recovery)),"}"];
  }
  if(name==="parse_path_segment_with_path_span") {
    const open=top(t,"{",top(t,"Ok")+3),end=groupEnd(t,open);
    check(t[end]==="else" && t[end+2]==="PathSegment",t.slice(end));
    // Retain the guard, failing explicitly if generic arguments are encountered.
    return [...t.slice(0,open+1),...t.slice(end-1)];
  }
  return t;
}

export async function pathFragment(input?:string) {
  const root=resolve(import.meta.dir,"../compiler"),output=resolve(import.meta.dir,"../output");
  const file=resolve(root,"rustc_parse/src/parser/path.rs"),target=resolve(output,"rustc_parse/src/parser/path.partial.ts");
  const index=moduleIndex(root,output);
  function path(...names:string[]) {
    const def=index.resolvePath(file,[names[0]]);
    check(def?.file && names.every(n=>index.resolvePath(file,[n])?.file===def.file),names);
    return modulePath(target,index.target(def.file).replace(/\.ts$/,".partial.ts"));
  }
  const t=rustTokens(input??await Bun.file(file).text()),impl=item(t,"impl","Parser");
  const style=item(t,"enum","PathStyle");
  const source=["use rustc_ast::token::{self,Token};use rustc_ast::{Generics,Path,PathSegment};use rustc_errors::PResult;",
    "use rustc_span::{Ident,Span};use thin_vec::ThinVec;use super::{Parser,TokenType};use crate::diagnostics::PathTripleColon;use crate::exp;",
    style.tokens.join(" "),impl.head.join(" ")+" {"];
  const out=[
    'import { looks } from "'+modulePath(target,resolve(import.meta.dir,"parse-cursor"))+'";',
    'import { Token, TokenKind as K } from "'+path("Token","TokenKind")+'";',
    'import { Generics, Path, PathSegment } from "'+path("Path","PathSegment","Generics")+'";',
    'import { Ident, Span, ThinVec, Option, Ref, Ok, PathTripleColon, unsupported } from "'+modulePath(target,resolve(import.meta.dir,"path"))+'";',
    'import { Parser as Base } from "'+path("Parser")+'";',
    'import { exp, TokenType } from "'+path("TokenType")+'";',"",
    unitEnum("PathStyle",parts(style.body).map(p=>{check(p.length===1,p);return {name:p[0],docs:[]};})),"","export class Parser extends Base {",
  ];
  for(const name of ["parse_path","parse_path_inner","parse_path_segments","parse_path_segments_with_path_span","eat_path_sep",
    "parse_path_segment","parse_path_segment_with_path_span","parse_path_segment_ident"]) {
    const {head,body}=item(impl.body,"fn",name),selected=project(name,body);
    const fn=head.indexOf("fn"),end=groupEnd(head,fn+2),params=parts(head.slice(fn+3,end-1));
    check(params.shift()?.join("")==="&mutself",head);
    const i=impl.body.findIndex((v,i)=>v==="fn" && impl.body[i+1]===name);
    const visible=impl.body.slice(i-4,i).join("")==="pub(super)";
    source.push((visible?"pub(super)":"")+head.join(" ")+" { "+selected.join(" ")+" }");
    out.push("    "+(visible||head[0]==="pub"?"public ":"")+name+"("+params.map(parameter).join(", ")+"): "+ty(head.slice(end+1))+" {",
      "        let self = this;",...lines(selected,true).map(l=>"        "+l),"    }");
  }
  const chain=item(t,"fn","chain_span");
  check(chain.body.join("")==="*node_span=Some(node_span.map_or(span,|s|s.to(span)));",chain.body);
  source.push("}",chain.tokens.join(" "));
  out.push("}","","function chain_span("+parts(chain.head.slice(3,-1)).map(parameter).join(", ")+") {",
    "    node_span.value = node_span.value === null ? span : Span.to(node_span.value, span);","}","");
  const ts=out.join("\n");
  const report=checkSimilarity("rustc_parse/src/parser/path.rs 片段",source.join("\n"),ts);
  return {target,report,ts};
}
if(import.meta.main) {
  const {target,ts,report}=await pathFragment();
  console.log(report);
  await Bun.write(target,ts);
}
