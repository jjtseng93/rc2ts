import {resolve} from "node:path";
import {groups,item,parts,top} from "./fragment";
import {expr} from "./function-fragment";
import {groupEnd,rustTokens,tsName} from "./rust";
import {moduleIndex,modulePath} from "./modules";
import {checkSimilarity} from "./similarity";

type Tokens=string[];
function check(ok:unknown,t:Tokens):asserts ok {
  if(!ok)throw SyntaxError("不支援的項目語法 "+t.slice(0,36).join(" "));
}
function bindings(b:Tokens) {
  return parts(b,";").map(p=>{
    const eq=top(p,"=");
    check(p[0]==="let" && eq<p.length,p);
    const dest=p.slice(p[1]==="mut"?2:1,eq).join("").replace("(","{ ").replace(")"," }")
      .replaceAll(",",", ").replace("Box<_>","Box<Item>");
    return "let "+dest+" = "+expr(p.slice(eq+1))+";";
  });
}

function project(name:string,b:Tokens) {
  if(name==="parse_crate_mod") {
    const end=top(b,";");
    return {body:b,code:[...bindings(b.slice(0,end)),"return new Crate("+expr(b.slice(end+1))+");"]};
  }
  if(name==="parse_mod") {
    const loop=top(b,"loop"),start=loop+1,after=groupEnd(b,start);
    const attr=top(b,";",0)+1,post=top(b,";",attr)+1;
    const next=top(b,"let",start+1),otherwise=top(b,"else",next),push=top(b,";",otherwise)+1;
    const open=top(b,"{",after),rest=groupEnd(b,open),tail=top(b,"Ok",rest);
    check(b.slice(attr,post).join("")==="letattrs=self.parse_inner_attributes()?;" &&
      b.slice(next,next+6).join("")==="letSome(item)=" && b.slice(otherwise,push).join("")==="else{break;};" &&
      b.slice(tail).join("")==="Ok((attrs,items,mod_spans))",b);
    const body=[...b.slice(0,start+1),...b.slice(next,open+1),...b.slice(rest-1)];
    const code=[...bindings(b.slice(0,loop)),
      "for (;;) {","    let item = "+expr(b.slice(next+6,otherwise))+";","    if (item === None) break;",
      "    "+expr(b.slice(push,after-2))+";","}",
      "if ("+expr(b.slice(after+1,open))+") return err();",...bindings(b.slice(rest,tail)),
      "return { attrs, items, spans: mod_spans };"];
    return {body,code};
  }
  if(name==="parse_item") {
    const end=top(b,";"),map=top(b,"map");
    check(b.slice(0,5).join("")==="letfn_parse_mode=FnParseMode{" &&
      b.slice(5,13).join("")==="req_name:|_,_|true" &&
      b.slice(map).join("")==="map(|i|i.map(Box::new))",b);
    const init=[...b.slice(3,7),"required",...b.slice(13,end)];
    return {body:b,code:["let fn_parse_mode: FnParseMode = "+expr(init).replace("required","() => true")+";",
      "return "+expr(b.slice(end+1,map-1))+";"]};
  }
  if(name==="parse_item_") {
    const start=top(b,"let"),after=top(b,";",start)+1,call=top(b,";",after)+1;
    check(b.slice(start,after).join("")==="letattrs=self.parse_outer_attributes()?;",b);
    return {body:[...b.slice(start,after),...b.slice(call)],code:[
      "if (self.check(exp.Pound)) return err();","let { attrs } = "+expr(b.slice(start+3,after-1))+";","return "+expr(b.slice(call))+";"]};
  }
  if(name==="parse_item_common") {
    const start=groupEnd(b,top(b,"{")),open=b.indexOf("{",start),found=top(b,"if",open+1);
    const yes=top(b,"{",found),end=groupEnd(b,yes),span=top(b,"let",yes+1),ret=top(b,"return",span);
    const fallback=top(b,"Ok",end);
    check(b.slice(start,open).join("")==="self.collect_tokens(None,attrs,force_collect,|this,mutattrs|" &&
      b.slice(found,yes).join("")==="ifletSome(kind)=kind" &&
      b.slice(ret,end-1).join("")==="returnOk((Some(item),Trailing::No,UsePreAttrPos::No));" &&
      b.slice(fallback).join("")==="Ok((None,Trailing::No,UsePreAttrPos::No))})",b.slice(start));
    // The non-capturing path passes the attributes directly to the closure.
    const recover=b.lastIndexOf("if",fallback);
    check(b.slice(recover,fallback).join("")==="if!attrs_allowed{this.recover_attrs_no_item(&attrs)?;}",b.slice(recover));
    const body=[...b.slice(start,yes+1),...b.slice(span,end),...b.slice(recover)];
    const code=["if (force_collect !== ForceCollect.No) return err();",
      ...bindings(b.slice(open+1,found)),"if (kind !== None) {",
      ...bindings(b.slice(span,ret)).map(l=>"    "+l),"    return item;","}",
      "if (vis.kind !== VisibilityKind.Inherited) return err();",
      "if (!attrs_allowed) this.recover_attrs_no_item(attrs);","return None;"];
    return {body,code};
  }
  if(name==="recover_attrs_no_item") {
    const first=top(b,";")+1,open=top(b,"{",first),end=groupEnd(b,open);
    const err=top(b,"let",end),stop=top(b,";",err)+1;
    check(b.slice(0,first).join("")==="let([start@end]|[start,..,end])=attrselse{returnOk(());};" &&
      b.slice(first,open).join("")==="letmsg=ifend.is_doc_comment()" && end===open+3 && b[open+1].startsWith('"') &&
      b.slice(err,stop).join("")==="letmuterr=self.dcx().struct_span_err(end.span,msg);" && b.slice(-4).join("")==="Err(err)",b);
    return {body:[...b.slice(0,first+3),b[open+1],...b.slice(err-1,stop),...b.slice(-4)],code:[
      "if (!attrs.length) return;","let end = attrs[attrs.length - 1];",
      "if (!end || !(\"span\" in end)) return err();","let msg = "+b[open+1]+";",
      "let error = self.psess.dcx().struct_span_fatal(end.span, msg);","error.emit_fatal();"]};
  }
  if(name==="parse_item_kind") {
    const info=top(b,"let",top(b,";",top(b,";")+1)+1);
    const test=top(b,"if",top(b,"else",info)+1),open=top(b,"{",test),after=groupEnd(b,open);
    const skip=top(b,"if",open+1),decl=groupEnd(b,top(b,"{",skip)),end=top(b,";",decl);
    const fallback=b.lastIndexOf("else");
    check(b.slice(info,info+3).join("")==="letinfo=" && b.slice(open+1,skip).join("")==="letdefaultness=def_();" &&
      b.slice(decl,end).join("").startsWith("let(ident,sig,generics,contract,body)=self.parse_fn(") &&
      b.slice(fallback).join("")==="else{returnOk(None);};Ok(Some(info))",b);
    const body=[...b.slice(0,info+3),...b.slice(test,skip),...b.slice(decl,after),...b.slice(fallback)];
    const code=[...bindings(b.slice(0,top(b,";"))),
      "if (!"+expr(b.slice(test+1,open))+") return None;","let defaultness = def;",
      ...bindings(b.slice(decl,end)),"let info = "+expr(b.slice(end+1,after-1))+";","return info;"];
    return {body,code};
  }
  check(name==="parse_defaultness",b);
  const first=top(b,"&&"),second=top(b,"else")+1,open=top(b,"{",second),end=groupEnd(b,open);
  const body=[...b.slice(0,first),"{","}","else",...b.slice(second,open+1),...b.slice(end-1)];
  return {body,code:["if ("+expr(b.slice(1,first))+" || "+expr(b.slice(second+1,open))+") return err();",
    "return "+expr(b.slice(end+2,-1))+";"]};
}

export async function itemFragment(input?:string) {
  const root=resolve(import.meta.dir,"../compiler"),output=resolve(import.meta.dir,"../output");
  const path="rustc_parse/src/parser/item",file=resolve(root,path+".rs"),target=resolve(output,path+".partial.ts");
  const index=moduleIndex(root,output);
  function from(name:string,partial=true) {
    const def=index.resolvePath(file,name.split("::"));
    check(def?.file,[name]);
    return modulePath(target,index.target(def.file).replace(/\.ts$/,partial?".partial.ts":".ts"));
  }
  const t=rustTokens(input??await Bun.file(file).text());
  const source=["use rustc_ast as ast;use rustc_ast::ast::*;use rustc_ast::util::case::Case;use rustc_errors::PResult;use rustc_span::Span;use thin_vec::ThinVec;use super::{AllowConstBlockItems,AttrWrapper,ExpTokenPair,FnContext,FnParseMode,FollowedByType,ForceCollect,Parser,Trailing,UsePreAttrPos};use crate::exp;"];
  const out=[
    'import { AttrVec, Crate, Defaultness, Item, ItemKind, ModSpans, Visibility, VisibilityKind } from "'+from("Item")+'";',
    'import { Case } from "'+from("Case",false)+'";',
    'import { AllowConstBlockItems, FollowedByType, ForceCollect } from "'+from("ForceCollect")+'";',
    'import { Parser as Base, FnContext, FnParseMode } from "'+from("FnParseMode")+'";',
    'import { ExpTokenPair, exp } from "'+from("ExpTokenPair")+'";',
    'import { PResult, Box, Span, Option, None, ThinVec, err, DUMMY_NODE_ID } from "'+modulePath(target,resolve(import.meta.dir,"parser"))+'";',
    "","export class Parser extends Base {"
  ];
  const names=new Set(["parse_crate_mod","parse_mod","parse_item","parse_item_","parse_item_common","parse_item_kind","recover_attrs_no_item","parse_defaultness"]);
  for(const impl of groups(t,"impl","Parser")) {
    const selected=[...names].filter(n=>groups(impl.body,"fn",n).length);
    if(!selected.length)continue;
    source.push(impl.head.join(" ")+" {");
    for(const name of selected) {
      names.delete(name);
      const m=item(impl.body,"fn",name),{head}=m;
      const open=top(head,"("),end=groupEnd(head,open);
      const args=parts(head.slice(open+1,end-1));
      check(args.shift()?.join("")==="&mutself",head);
      const pos=impl.body.findIndex((v,i)=>v==="fn" && impl.body[i+1]===name);
      const visible=impl.body.slice(pos-4,pos).join("")==="pub(super)";
      const {body,code}=project(name,m.body);
      source.push((visible?"pub(super) ":"")+head.join(" ")+" { "+body.join(" ")+" }");
      const type=(p:Tokens)=>p.join("").replace(/^&(?:mut)?/,"").replace("PResult<'a,","PResult<")
        .replace("AttrWrapper","AttrVec").replace("[Attribute]","AttrVec").replace("()","void")
        .replace("ast::Crate","Crate").replace(/^bool$/,"boolean");
      const result=type(head.slice(end+1)).replace("(AttrVec,ThinVec<Box<Item>>,ModSpans)",
        "{ attrs: AttrVec, items: ThinVec<Box<Item>>, spans: ModSpans }");
      out.push("    "+(visible||head[0]==="pub"?"public ":"")+name+"("+args.map(p=>tsName(p[0])+": "+type(p.slice(2))).join(", ")+"): "+result+" {",
        ...(code.some(l=>l.includes("self."))?["        let self = this;"]:[]),...code.map(l=>"        "+l),"    }","");
    }
    source.push("}");
  }
  check(!names.size,[...names]);
  const ts=[...out,"}",""].join("\n");
  const report=checkSimilarity(path+".rs 片段",source.join("\n"),ts);
  return {target,ts,report};
}

if(import.meta.main) {
  const {target,ts,report}=await itemFragment();
  console.log(report);
  await Bun.write(target,ts);
}
