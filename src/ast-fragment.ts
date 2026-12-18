import {resolve} from "node:path";
import {item,parts,top} from "./fragment";
import {moduleIndex,modulePath} from "./modules";
import {groupEnd,rustTokens} from "./rust";
import {unitEnum} from "./unit-enum";
import {symbols} from "./token-type-fragment";
import {checkSimilarity} from "./similarity";

type Tokens=string[];
function check(ok:unknown,t:Tokens):asserts ok {
  if(!ok) throw SyntaxError("不支援的 AST 語法 "+t.slice(0,30).join(" "));
}

function field(t:Tokens) {
  const [vis,name,colon,...ty]=t;
  check(vis==="pub" && colon===":" && ty.every(v=>/^(?:\w+|[(),<>])$/.test(v)),t);
  return name+": "+ty.join("").replace(/\((\w+),(\w+)\)/g,"[$1, $2]");
}

function expr(t:Tokens):string {
  const raw=t.join("");
  if(raw==="None") return "null";
  const matched=/^!matches!\(self,\w+\{(\w+):(\w+)::(\w+),\.\.\}\)$/.exec(raw);
  if(matched) return "self."+matched[1]+" !== "+matched[2]+"."+matched[3];
  const span=/^([\w.]+)\.to\((.+)\)$/.exec(raw);
  if(span) return "Span.to("+span[1]+", "+expr(t.slice(top(t,"(")+1,-1))+")";
  const first=/^([\w.]+)\.first\(\)\.is_some_and\(\|(\w+)\|(\w+)\.([\w.]+)==(\w+)::(\w+)\)$/.exec(raw);
  if(first && first[2]===first[3]) return first[1]+"[0]?."+first[4]+" === "+first[5]+"."+first[6];
  if(t[0]==="thin_vec" && t[1]==="!" && t[2]==="[" && groupEnd(t,2)===t.length)
    return "thin_vec("+expr(t.slice(3,-1))+")";
  check(t.every(v=>/^(?:\w+|::|[.(),\[\]]|==|&&|\|\|)$/.test(v)),t);
  return raw.replaceAll("::",".").replaceAll(",",", ").replaceAll(".len()",".length")
    .replaceAll("=="," === ").replaceAll(".is_none()"," === null").replaceAll("&&"," && ")
    .replace(/\.then\(\|\|(.+)\)$/," ? $1 : null");
}

function method(name:string,fields:string[],m:ReturnType<typeof item>) {
  const {head,body}=m;
  const end=groupEnd(head,3),params=head.slice(4,end-1),receiver=params.join("")==="&self";
  check(head[0]==="pub" && head[1]==="fn" && head[end]==="->",head);
  const result=head.slice(end+1).join("");
  const lines=["    public "+(receiver?"":"static ")+head[2]+"("+
    (receiver?"":params.join("").replaceAll(":",": "))+"): "+(result==="Self"?name:result)+" {"];
  if(receiver) lines.push("        let self = this;");
  if(body[0]===name && body[1]==="{") {
    check(groupEnd(body,1)===body.length,body);
    const init=new Map(parts(body.slice(2,-1)).map(f=>[f[0],expr(f.length===1?f:f.slice(2))]));
    check(init.size===fields.length && fields.every(k=>init.has(k)),body);
    for(const [key,value] of init) if(value.startsWith("thin_vec(")) {
      lines.push("        let "+key+" = "+value+";");
      init.set(key,key);
    }
    lines.push("        return new "+name+"("+fields.map(k=>init.get(k)).join(", ")+");");
  } else {
    const value=expr(body);
    const span=/([\w.]+\.dspan)\.entire\(\)/.exec(value);
    if(span) lines.push('        if (!('+span[1]+' instanceof DelimSpan)) throw Error("span");');
    lines.push("        return "+value+";");
  }
  return [...lines,"    }"].join("\n");
}

export async function astFragment(input?:string) {
  const root=resolve(import.meta.dir,"../compiler"),output=resolve(import.meta.dir,"../output");
  const file=resolve(root,"rustc_ast/src/ast.rs"),target=resolve(output,"rustc_ast/src/ast.partial.ts");
  const index=moduleIndex(root,output);
  function path(name:string) {
    const def=index.resolvePath(file,[name]);
    check(def?.file,[name]);
    return modulePath(target,index.target(def.file).replace(/\.ts$/,".partial.ts"));
  }
  const sym=index.resolvePath(file,["Ident"]);
  check(sym?.file,["Ident"]);
  const rootName=symbols(rustTokens(await Bun.file(sym.file).text())).get("kw.PathRoot");
  check(rootName,["PathRoot"]);
  const t=rustTokens(input??await Bun.file(file).text());
  const source=["use rustc_span::{Ident,Span,kw};use thin_vec::{ThinVec,thin_vec};use crate::token::Delimiter;",
    "use crate::tokenstream::{DelimSpan,LazyTokenStream,TokenStream};pub use crate::node_id::{DUMMY_NODE_ID,NodeId};"];
  const out=[
    'import { Ident, Span, ThinVec, thin_vec, Box, Option, bool, NodeId, DUMMY_NODE_ID, LazyTokenStream, GenericArgs, Attribute,',
    '    BlockCheckMode, StmtKind, ItemKind, Visibility, Const, CoroutineMarker, Safety, Extern, Ty, Pat, FnRetTy,',
    '    Defaultness, Generics, FnContract, EiiImpl } from "'+modulePath(target,resolve(import.meta.dir,"ast"))+'";',
    'import { Delimiter } from "'+path("Delimiter")+'";',
    'import { DelimSpan, TokenStream } from "'+path("TokenStream")+'";',
    'const kw = { PathRoot: '+rootName+' };',"",
  ];
  const start=top(t,"AttrVec");
  check(t[start-1]==="type" && t[start-2]==="pub",t.slice(start-2,start+5));
  const alias=t.slice(start,top(t,";",start)+1).join("");
  source.push("pub type "+alias);
  out.push("export type "+alias,"");
  function record(name:string,methods:string[]=[]) {
    const def=item(t,"struct",name),fields=parts(def.body).map(field);
    source.push(def.tokens.join(" "));
    if(!methods.length) {
      out.push("export interface "+def.head.slice(2).join("")+" {",...fields.map(f=>"    "+f+","),"}","");
      return;
    }
    const impl=item(t,"impl",name);
    source.push(impl.head.join(" ")+" {");
    out.push("export class "+name+" {","    constructor("+fields.map(f=>"public "+f).join(", ")+") {}");
    for(const fn of methods) {
      const m=item(impl.body,"fn",fn);
      source.push(m.tokens.join(" "));
      out.push(method(name,fields.map(f=>f.split(":")[0]),m));
    }
    source.push("}");
    out.push("}","");
  }
  record("Path",["from_ident","is_global","is_single_argless_ident","as_single_argless_ident"]);
  record("PathSegment",["from_ident","path_root"]);
  record("MacCallStmt");
  const style=item(t,"enum","MacStmtStyle");
  source.push(style.tokens.join(" "));
  out.push(unitEnum("MacStmtStyle",parts(style.body).map(p=>{
    check(p.length===1,p);
    return {name:p[0],docs:[]};
  })),"");
  record("MacCall",["span"]);
  record("DelimArgs",["need_semicolon"]);
  for(const name of ["Stmt","Block","Param","FnDecl","FnHeader","FnSig","Fn","Item","ModSpans","Crate"]) record(name);
  const ts=out.join("\n");
  const report=checkSimilarity("rustc_ast/src/ast.rs 片段",source.join("\n"),ts);
  return {target,report,ts};
}

if(import.meta.main) {
  const {target,ts,report}=await astFragment();
  console.log(report);
  await Bun.write(target,ts);
}
