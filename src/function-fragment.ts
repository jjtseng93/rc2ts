import {resolve} from "node:path";
import {item,parts,top,matchArms} from "./fragment";
import {groupEnd,rustTokens,tsName} from "./rust";
import {unitEnum} from "./unit-enum";
import {moduleIndex,modulePath} from "./modules";
import {checkSimilarity} from "./similarity";

type Tokens=string[];
function check(ok:unknown,t:Tokens):asserts ok {
  if(!ok)throw SyntaxError("不支援的函式宣告 "+t.slice(0,35).join(" "));
}

export function expr(t:Tokens):string {
  const raw=t.join("");
  if(t[0]==="&")return expr(t.slice(t[1]==="mut"?2:1));
  if(t[0]==="!")return "!"+expr(t.slice(1));
  if(t.at(-1)==="?")return expr(t.slice(0,-1));
  if(t[0]==="exp" && t[1]==="!" && t.length===5)return "exp."+t[3];
  if(raw==="self.prev_token.span.shrink_to_hi()")return "Span.shrink_to_hi(self.prev_token.span)";
  if(raw==="self.token==TokenKind::Semi")return "self.token.kind === TokenKind.Semi";
  if(raw==="sig_lo.to(sig_hi)")return "Span.to(sig_lo, sig_hi)";
  if(raw==="lo.to(self.prev_token.span)" || raw==="lo.to(this.prev_token.span)")return "Span.to(lo, "+t[4]+".prev_token.span)";
  if(raw==="post_attr_lo.with_hi(post_attr_lo.lo())")return "Span.with_hi(post_attr_lo, post_attr_lo.lo)";
  if(raw==="ThinVec::new()")return "ThinVec.new()";
  if(raw==="def==&Defaultness::Implicit")return "def === Defaultness.Implicit";
  if(t[0]==="ast" && t[1]==="::" && t[3]==="{")return expr(t.slice(2));
  if(t[0]==="if") {
    const open=top(t,"{"),after=groupEnd(t,open);
    check(t[after]==="else" && groupEnd(t,after+1)===t.length,t);
    return expr(t.slice(1,open))+" ? "+expr(t.slice(open+1,after-1))+" : "+expr(t.slice(after+2,-1));
  }
  if(t[0]==="Ok" && groupEnd(t,1)===t.length)return expr(t.slice(2,-1));
  if(t[0]==="(" && groupEnd(t,0)===t.length) {
    const fields=parts(t.slice(1,-1));
    check(fields.length===5 && fields[1][0]==="FnSig",t);
    return "{ "+fields.map((p,i)=>(i===1?"sig: ":"")+expr(p)).join(", ")+" }";
  }
  if(t[1]==="{" && groupEnd(t,1)===t.length)
    return "{ "+parts(t.slice(2,-1)).map(p=>p.length===1?p[0]:p[0]+": "+expr(p.slice(2))).join(", ")+" }";
  const open=top(t,"(");
  if(open<t.length && groupEnd(t,open)===t.length)
    return expr(t.slice(0,open))+"("+parts(t.slice(open+1,-1)).map(expr).join(", ")+")";
  check(/^[\w.:]+$/.test(raw),t);
  return tsName(raw.replaceAll("::","."));
}

function fnBody(b:Tokens) {
  const semi=top(b,";"),test=top(b,"if",semi),brace=top(b,"if",test+1);
  const or=top(b,"||",brace),open=top(b,"{",brace),after=groupEnd(b,open);
  const first=top(b,";",open+1),second=top(b,";",first+1),map=top(b,"map",second);
  const restore=top(b,";",map)+1,extend=top(b,";",after)+1;
  check(b.slice(test,brace).join("")==="ifhas_semi{self.expect_semi()?;*sig_hi=self.prev_token.span;(AttrVec::new(),None)}else" &&
    b.slice(or,open).join("")==="||self.token.is_metavar_block()" &&
    b.slice(restore,after-1).join("")==="self.in_fn_body=prev_in_fn_body;res?" &&
    b.slice(extend).join("")==="attrs.extend(inner_attrs);Ok(body)",b);
  // A successful block already has the two fields of the map result. Skip
  // synthetic error statements and restore the flag even on a thrown error.
  const body=[...b.slice(0,or),...b.slice(open,map-1),...b.slice(restore-1,after),...b.slice(extend-1)];
  const code=["let has_semi = "+expr(b.slice(3,semi))+";",
    "if (has_semi) {","    self.expect(exp.Semi);","    sig_hi.hi = self.prev_token.span.hi;","    return None;","}",
    "if (!"+expr(b.slice(brace+1,or))+") return err();",
    "let prev_in_fn_body = "+expr(b.slice(open+4,first))+";",
    "self.in_fn_body = "+expr(b.slice(first+5,second))+";",
    "try {","    let res = "+expr(b.slice(second+4,map-1))+";",
    "    for (const attr of res.attrs) attrs.push(attr);","    return res.block;","} finally {",
    "    self.in_fn_body = prev_in_fn_body;","}"];
  return {body,code};
}

function project(name:string,b:Tokens) {
  if(name==="parse_fn_body")return fnBody(b);
  if(name==="check_fn_front_matter") {
    const first=top(b,";"),second=top(b,";",first+1),cond=top(b,"||",second+1);
    const and=top(b,"&&",cond+1),open=top(b,"(",and+1),block=b.indexOf("{",open);
    const pair=top(b,"||",block+1),start=pair+3;
    const insensitive=top(b,"||",start);
    check(b.slice(0,10).join("")==="constALL_QUALS:&[ExpKeywordPair]=&[" &&
      b.slice(cond+1,and).join("")==="quals.iter().any(|&exp|self.check_keyword_case(exp,case))" &&
      b.slice(block+1,pair).join("")==="t.is_keyword_case(kw::Fn,case)" &&
      b.slice(start,insensitive).join("")==="t.non_raw_ident().is_some_and(|i|quals.iter().any(|exp|exp.kw==i.name)&&i.is_reserved())",b);
    const all=parts(b.slice(10,first-1)).map(expr);
    const alt=top(b,"else",first+1);
    const other=parts(b.slice(alt+4,second-2)).map(expr);
    check(all.slice(1).join()===other.join() && all[0]==="exp.Pub",b);
    // The caller requests a strict function item. Foreign modules, async
    // blocks and traits still fail in parse_fn, before creating an item.
    const body=[...b.slice(0,insensitive),")",")","}",")"];
    const code=["if ($case !== Case.Sensitive) return err();",
      "const ALL_QUALS = ["+all.join(", ")+"];",
      "let quals = check_pub ? ALL_QUALS : ["+other.join(", ")+"];",
      "return "+expr(b.slice(second+1,cond))+" ||",
      "    quals.some(q => self.check_keyword_case(q, $case)) && self.look_ahead(1, looksFn(quals));"];
    return {body,code};
  }
  if(name==="parse_fn_decl")return {body:b,code:["return new Decl("+expr(b).replace("{ inputs: ","").replace(", output: ",", ").replace(/ }$/,"")+");"]};
  if(name==="parse_fn_params") {
    const start=top(b,"let",1),open=b.indexOf("{",start),end=groupEnd(b,open);
    const call=top(b,"let",top(b,";",top(b,";",open+1)+1)+1);
    const stop=top(b,"or_else",call)-1;
    check(b.slice(start,open).join("")==="let(mutparams,_)=self.parse_paren_comma_seq(|p|" &&
      b.slice(call,stop).join("")==="letparam=p.parse_param_general(fn_parse_mode,first_param)" &&
      b.slice(end-6,end).join("")==="first_param=false;param}",b.slice(start));
    const body=[...b.slice(start,open+1),
      ...b.slice(end-1,end+3),...b.slice(-4)];
    return {body,code:['let params = Decl.parse_paren_comma_seq(self);',"return params;"]};
  }
  const body:Tokens=[],code:string[]=[];
  if(name==="parse_fn_front_matter") {
    const vars=new Set(["constness","coroutine_marker","safety","ext"]);
    for(let i=0;i<b.length;) {
      if(b[i]==="let") {
        const end=top(b,";",i);
        if(vars.delete(b[i+1])) {
          body.push(...b.slice(i,end+1));
          code.push("let "+b[i+1]+" = "+expr(b.slice(i+3,end))+";");
        }
        i=end+1;
      } else if(b[i]==="if") {
        const open=top(b,"{",i);
        if(b[i+1]==="!") {
          check(b[i+4]==="eat_keyword_case",b.slice(i,open));
          body.push(...b.slice(i,open+1),"}");
          code.push("if ("+expr(b.slice(i+1,open))+") return err();");
        }
        i=groupEnd(b,open);
      } else {
        check(!vars.size && b[i]==="Ok",b.slice(i));
        body.push(...b.slice(i));
        code.push("return "+expr(b.slice(i))+";");
        break;
      }
    }
  } else {
    check(name==="parse_fn" && b[1]==="fn_span",b);
    // Keep the successful match arm, dropping only the impl typo diagnostic.
    const declared=new Set<string>();
    for(let i=top(b,";")+1;i<b.length;) {
      const end=top(b,";",i);
      if(end===b.length) {
        body.push(...b.slice(i));
        code.push("return "+expr(b.slice(i))+";");
        break;
      }
      const eq=top(b,"=",i),binding=b[eq-1];
      let value=b.slice(eq+1,end);
      if(value[0]==="match") {
        const start=top(value,"{"),arms=matchArms(value.slice(start+1,-1));
        check(arms[0].tokens.join("")==="Ok(decl)=>decl,",value);
        body.push(...b.slice(i,eq+1),...value.slice(0,start+1),...arms[0].tokens,"}",";");
        value=value.slice(1,start);
      } else body.push(...b.slice(i,end+1));
      const dest=b[i]==="let"?binding:expr(b.slice(i,eq));
      const init=b[i]==="let" && !declared.has(dest);
      if(init)declared.add(dest);
      const rhs=expr(value);
      code.push((init?"let ":"")+dest+(init && dest==="fn_params_end"?": Option<Span>":"")+" = "+(dest==="sig_hi"?"Span.with_hi("+rhs+", "+rhs+".hi)":rhs)+";");
      i=end+1;
    }
  }
  return {body,code};
}

export async function functionFragment(input?:string) {
  const root=resolve(import.meta.dir,"../compiler"),output=resolve(import.meta.dir,"../output");
  const path="rustc_parse/src/parser/function",file=resolve(root,path+".rs"),target=resolve(output,path+".partial.ts");
  const index=moduleIndex(root,output);
  function from(name:string,partial=true) {
    const def=index.resolvePath(file,name.split("::"));
    check(def?.file,[name]);
    return modulePath(target,index.target(def.file).replace(/\.ts$/,partial?".partial.ts":".ts"));
  }
  const t=rustTokens(input??await Bun.file(file).text()),impl=item(t,"impl","Parser");
  const source=["use rustc_ast::ast::*;use rustc_ast::token::TokenKind;use rustc_ast::util::case::Case;use rustc_errors::PResult;use rustc_span::edition::Edition;use rustc_span::{Ident,Span};use thin_vec::ThinVec;use super::ty::{AllowPlus,RecoverQPath,RecoverReturnSign};use super::Parser;use crate::exp;"];
  const out=[
    'import { AttrVec, Block, BlockCheckMode, FnContract, FnDecl, FnHeader, FnSig, Generics, Param, Visibility } from "'+from("FnSig")+'";',
    'import { Case } from "'+from("Case",false)+'";',
    'import { Edition } from "'+from("Edition")+'";',
    'import { Parser as Base, AllowPlus, RecoverQPath, RecoverReturnSign } from "'+from("AllowPlus")+'";',
    'import { looksFn } from "'+modulePath(target,resolve(import.meta.dir,"parse-cursor"))+'";',
    'import { PResult, Box, Ident, Span, Option, None, Some, ThinVec, token as TokenKind, exp, err, Decl } from "'+modulePath(target,resolve(import.meta.dir,"parser"))+'";',""
  ];
  const req=top(t,"ReqName"),alias=t.slice(req-1,top(t,";",req)+1);
  check(alias.join("")==="typeReqName=fn(Edition,IsDotDotDot)->bool;",alias);
  source.push(alias.join(" "));
  out.push("type ReqName = (edition: Edition, dots: IsDotDotDot) => boolean;","");
  for(const name of ["IsDotDotDot","FnParseMode","FnContext","FrontMatterParsingMode"]) {
    const def=item(t,name==="FnParseMode"?"struct":"enum",name);
    source.push("pub(crate) "+def.tokens.join(" "));
    if(name==="FnParseMode")out.push("export interface FnParseMode {",...parts(def.body).map(p=>{
      check(p.slice(0,4).join("")==="pub(super)" && p[5]===":",p);
      return "    "+p[4]+": "+p[6].replace(/^bool$/,"boolean")+",";
    }),"}","");
    else out.push(unitEnum(name,parts(def.body).map(p=>{
      check(p.length===1,p);
      return {name:p[0],docs:[]};
    })),"");
  }
  source.push(impl.head.join(" ")+" {");
  out.push("export class Parser extends Base {");
  for(const name of ["parse_fn","parse_fn_body","check_fn_front_matter","parse_fn_front_matter","parse_fn_decl","parse_fn_params"]) {
    const m=item(impl.body,"fn",name),{head}=m;
    const open=top(head,"("),end=groupEnd(head,open);
    const args=parts(head.slice(open+1,end-1));
    check(args.shift()?.join("")==="&mutself",head);
    const pos=impl.body.findIndex((v,i)=>v==="fn" && impl.body[i+1]===name);
    const visible=impl.body.slice(pos-4,pos).join("")==="pub(super)";
    const {body,code}=project(name,m.body);
    source.push((visible?"pub(super) ":"")+head.join(" ")+" { "+body.join(" ")+" }");
    const type=(p:Tokens)=>p.join("").replace(/^&(?:mut)?/,"").replace("PResult<'a,","PResult<").replace(/^bool$/,"boolean");
    const result=type(head.slice(end+1)).replace("(Ident,FnSig,Generics,Option<Box<FnContract>>,Option<Box<Block>>)",
      "{ ident: Ident, sig: FnSig, generics: Generics, contract: Option<Box<FnContract>>, body: Option<Box<Block>> }");
    out.push("    "+(visible?"public ":"")+name+"("+args.map(p=>tsName(p[0])+": "+type(p.slice(2))).join(", ")+"): "+result+" {",
      "        let self = this;",...code.map(l=>"        "+l),"    }","");
  }
  source.push("}");
  const ts=[...out,"}",""].join("\n");
  const report=checkSimilarity(path+".rs 片段",source.join("\n"),ts);
  return {target,ts,report};
}

if(import.meta.main) {
  const {target,ts,report}=await functionFragment();
  console.log(report);
  await Bun.write(target,ts);
}
