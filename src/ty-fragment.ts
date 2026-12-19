import {resolve} from "node:path";
import {item,matchArms,parts,top} from "./fragment";
import {moduleIndex,modulePath} from "./modules";
import {groupEnd,rustTokens} from "./rust";
import {select} from "./projection";
import {unitEnum} from "./unit-enum";
import {checkSimilarity} from "./similarity";

type Tokens=string[];
function check(ok:unknown,t:Tokens):asserts ok {
  if(!ok)throw SyntaxError("不支援的型別解析語法 "+t.slice(0,28).join(" "));
}

function expression(t:Tokens):string {
  const raw=t.join("");
  if(raw==="self.prev_token.span.shrink_to_hi()")return "Span.shrink_to_hi(self.prev_token.span)";
  if(raw==="lo.to(self.prev_token.span)")return "Span.to(lo, self.prev_token.span)";
  if(raw==="ts.into_iter().next().unwrap()")return "ts[0]";
  if(raw==="ts.len()==1&&matches!(trailing_comma,Trailing::No)")return "ts.length === 1 && trailing_comma === Trailing.No";
  if(raw==="recover_return_sign.can_recover(&self.token.kind)")return "can_recover(recover_return_sign, self.token.kind)";
  if(raw==="Box::new(Ty{kind,span,id:ast::DUMMY_NODE_ID})")return "Box.new<Ty>({ kind, span, id: DUMMY_NODE_ID })";
  if(t.at(-1)==="?")return expression(t.slice(0,-1));
  if(t[0]==="exp" && t[1]==="!" && t.length===5)return "exp."+t[3];
  const open=top(t,"(");
  if(open<t.length && groupEnd(t,open)===t.length)
    return expression(t.slice(0,open))+"("+parts(t.slice(open+1,-1)).map(expression).join(", ")+")";
  check(/^[\w.:]+$/.test(raw),t);
  return raw.replaceAll("::",".");
}

function recover(t:Tokens,source:string[]) {
  const impl=item(t,"impl","RecoverReturnSign"),m=item(impl.body,"fn","can_recover");
  source.push(impl.tokens.join(" "));
  check(m.body.slice(0,3).join("")==="matchself{",m.body);
  const arms=matchArms(m.body.slice(3,-1));
  const lines=["export function can_recover(self: RecoverReturnSign, tok: TokenKind): boolean {"];
  for(const {pattern,value} of arms) {
    check(pattern[0]==="Self" && pattern.length===3,pattern);
    if(value.join("")==="false")continue;
    check(value.slice(0,5).join("")==="matches!(token,",value);
    const cond=parts(value.slice(5,-1),"|").map(p=>"tok === "+expression(p)).join(" || ");
    lines.push("    if (self === RecoverReturnSign."+pattern[2]+") return "+cond+";");
  }
  return [...lines,"    return false;","}",""];
}

function project(name:string,b:Tokens) {
  const code:string[]=["let self = this;"];
  let body=b.slice();
  if(name==="parse_ret_ty") {
    const ate=top(b,";",0)+1,first=top(b,"{",ate),second=top(b,"{",groupEnd(b,first));
    const result=top(b,";",ate)+1,yes=top(b,"{",result+2),match=top(b,"{",yes+6);
    const arms=matchArms(b.slice(match+1,groupEnd(b,match)-1));
    check(b.slice(ate,ate+4).join("")==="letate_arrow=if" && b[first+1]==="true" &&
      b.slice(yes+1,match).join("").startsWith("FnRetTy::Ty(matchself.parse_ty_common(") &&
      arms[0].tokens.join("")==="Ok(ty)=>ty,",b);
    const no=groupEnd(b,yes)+1;
    check(b[no]==="{" && b.at(-2)==="}",b);
    // Retain the arrow tests but reject invalid arrows instead of emitting diagnostics.
    body=[...b.slice(ate,second+1),...b.slice(groupEnd(b,second)-1,match+1),
      ...arms[0].tokens,...b.slice(groupEnd(b,match)-1)];
    code.push("let ate_arrow = "+expression(b.slice(ate+4,first))+" ? true",
      "    : "+expression(b.slice(groupEnd(b,first)+2,second))+" ? err() : false;",
      "return (ate_arrow ? FnRetTy.Ty("+expression(b.slice(yes+6,match))+")",
      "    : "+expression(b.slice(no+1,-2))+");");
  } else if(name==="parse_ty_common") {
    const lo=b.findIndex((v,i)=>v==="let" && b[i+1]==="lo");
    const kind=b.findIndex((v,i)=>v==="let" && b[i+1]==="kind");
    const span=b.findLastIndex((v,i)=>v==="let" && b[i+1]==="span");
    check(lo>=0 && lo<kind && span>kind,b);
    body=[...b.slice(lo,top(b,";",lo)+1),...b.slice(kind,kind+3)];
    code.push("let lo = "+expression(b.slice(lo+3,top(b,";",lo)))+";");
    const wanted=new Set(["OpenParen","Bang","Underscore","check_path"]);
    for(let i=kind+3;b[i]==="if";) {
      const open=top(b,"{",i),after=groupEnd(b,open);
      const cond=b.slice(i+1,open),macro=cond.indexOf("exp");
      if(wanted.delete(macro>=0?cond[macro+3]:cond[2])) {
        if(body.at(-1)==="}")body.push("else");
        body.push(...b.slice(i,after));
        code.push((code.length===2?"let kind = ":"    : ")+expression(cond)+" ? "+expression(b.slice(open+1,after-1)));
      }
      if(!wanted.size)break;
      check(b[after]==="else",b.slice(after));
      i=after+1;
    }
    check(!wanted.size,[...wanted]);
    const first=top(b,";",span),second=top(b,";",first+1);
    check(b.slice(-5,-1).join("")==="Ok(ty)",b.slice(-10));
    body.push(";",...b.slice(span,second+1),...b.slice(-5,-1));
    code.push("    : err();","let span = "+expression(b.slice(span+3,first))+";",
      "let ty = "+expression(b.slice(first+5,second))+";","return Ok(ty);");
  } else if(name==="parse_path_start_ty"){
    body=select(b,"let path = self.parse_path_inner(PathStyle::Type,ty_generics)?;", "Ok(TyKind::Path(None,path))");
    code.push("let path = "+expression(body.slice(3,top(body,";")))+";","return "+expression(body.slice(top(body,";")+1))+";");
  } else if(name==="parse_paren_start_ty") {
    // Only the fallback arm applies to the non-trait kinds selected here.
    const seq=top(b,";")+1,closure=b.indexOf("{",seq),first=top(b,";",closure+1);
    const test=top(b,"if"),open=top(b,"{",test),end=top(b,";",open+1);
    const match=top(b,"match",open+1),block=top(b,"{",match);
    const fallback=b.lastIndexOf("_"),after=groupEnd(b,open);
    check(b.slice(seq,closure).join("")==="let(ts,trailing_comma)=self.parse_paren_comma_seq(|p|" &&
      b.slice(closure+1,first).join("")==="letty=p.parse_ty()?" && b[fallback+1]==="=>",b);
    body=[...b.slice(seq,first+1),...b.slice(groupEnd(b,closure)-5,end+1),
      ...b.slice(match,block+1),...b.slice(fallback)];
    code.push('let [ts, trailing_comma] = self.parse_paren_comma_seq(parseElement("Ty"));',
      'if (!Array.isArray(ts)) throw Error("types");',
      "if ("+expression(b.slice(test+1,open))+") {",
      "    let ty = "+expression(b.slice(open+4,end))+";",
      "    return "+expression(b.slice(fallback+2,top(b,",",fallback)))+";",
      "} else {","    return "+expression(b.slice(after+2,-1))+";","}");
  } else if(name==="mk_ty") {
    code.length=0;
    code.push("return "+expression(b)+";");
  } else {
    if(name==="parse_ty")body=b.slice(groupEnd(b,top(b,"{")));
    if(name==="parse_ty_for_param") {
      const end=top(b,";");
      body=[...b.slice(0,end+1),...b.slice(-4)];
      code.push("let ty = "+expression(b.slice(3,end))+";","return "+expression(b.slice(-4))+";");
    } else code.push("return "+expression(body)+";");
  }
  return {body,code};
}

export async function tyFragment(input?:string) {
  const root=resolve(import.meta.dir,"../compiler"),output=resolve(import.meta.dir,"../output");
  const path="rustc_parse/src/parser/ty",file=resolve(root,path+".rs"),target=resolve(output,path+".partial.ts");
  const index=moduleIndex(root,output);
  function from(name:string) {
    const def=index.resolvePath(file,name.split("::"));
    check(def?.file,[name]);
    return modulePath(target,index.target(def.file).replace(/\.ts$/,".partial.ts"));
  }
  const t=rustTokens(input??await Bun.file(file).text()),impl=item(t,"impl","Parser");
  const source=["use rustc_ast::token::{self,TokenKind};use rustc_ast::{self as ast,DUMMY_NODE_ID,FnRetTy,Generics,Ty,TyKind};use rustc_errors::PResult;use rustc_span::Span;use super::{Parser,Trailing,PathStyle};use crate::exp;"];
  const out=[
    'import { TokenKind as token, TokenKindValue as TokenKind } from "'+from("TokenKind")+'";',
    'import { FnRetTy, Generics, Ty, TyKind } from "'+from("FnRetTy")+'";',
    'import { Parser as Base } from "'+from("super::generics")+'";',
    'import { PathStyle } from "'+from("PathStyle")+'";',
    'import { Trailing } from "'+from("Trailing")+'";',
    'import { PResult, Box, Span, Ok, Option, None, Some, exp, err, parseElement, DUMMY_NODE_ID } from "'+modulePath(target,resolve(import.meta.dir,"parser"))+'";',""
  ];
  for(const name of ["AllowPlus","RecoverQPath","RecoverQuestionMark","RecoverReturnSign","AllowCVariadic"]) {
    const def=item(t,"enum",name);
    source.push(def.tokens.join(" "));
    out.push(unitEnum(name,parts(def.body).map(p=>{
      check(p.length===1,p);
      return {name:p[0],docs:[]};
    })),"");
    if(name==="RecoverReturnSign")out.push(...recover(t,source));
  }
  source.push(impl.head.join(" ")+" {");
  out.push("export class Parser extends Base {");
  for(const name of ["parse_ty","parse_ty_with_generics_recovery","parse_ty_for_param","parse_ty_no_plus","parse_as_cast_ty",
    "parse_ty_no_question_mark_recover","parse_ty_for_where_clause","parse_ret_ty","parse_ty_common","parse_paren_start_ty","parse_path_start_ty","mk_ty"]) {
    const m=item(impl.body,"fn",name),{head}=m;
    const open=top(head,"("),end=groupEnd(head,open);
    const args=parts(head.slice(open+1,end-1));
    check(["&self","&mutself"].includes(args.shift()?.join("")??""),head);
    const pos=impl.body.findIndex((v,i)=>v==="fn" && impl.body[i+1]===name);
    const visible=impl.body.slice(pos-4,pos).join("")==="pub(super)";
    const {body,code}=project(name,m.body);
    source.push((visible?"pub(super) ":"")+head.join(" ")+" { "+body.join(" ")+" }");
    const type=(p:Tokens)=>p.join("").replaceAll("&","").replace("PResult<'a,","PResult<").replace(":",": ");
    out.push("    "+(visible||head[0]==="pub"?"public ":"")+name+"("+args.map(type).join(", ")+"): "+type(head.slice(end+1))+" {",
      ...code.map(l=>"        "+l),"    }","");
  }
  source.push("}");
  const ts=[...out,"}",""].join("\n");
  const report=checkSimilarity(path+".rs 片段",source.join("\n"),ts);
  return {target,ts,report};
}

if(import.meta.main) {
  const {target,ts,report}=await tyFragment();
  console.log(report);
  await Bun.write(target,ts);
}
