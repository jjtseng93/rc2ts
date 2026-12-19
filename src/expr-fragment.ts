import {resolve} from "node:path";
import {item,parts,top} from "./fragment";
import {moduleIndex,modulePath} from "./modules";
import {groupEnd,rustTokens} from "./rust";
import {blockLines,expression} from "./stmt-fragment";
import {assocMethods} from "./assoc-fragment";
import {select} from "./projection";
import {checkSimilarity} from "./similarity";

type Tokens=string[];
function check(ok:unknown,t:Tokens):asserts ok {
  if(!ok)throw SyntaxError("不支援的運算式 "+t.slice(0,40).join(" "));
}

// Keep only unqualified paths, calls and ordinary macro invocations. A
// qualified path or struct expression must not fall through as a plain path.
function pathStart(b:Tokens) {
  const q=top(b,"if"),plain=groupEnd(b,top(b,"{",q))+1;
  const pair=b.slice(plain+2,groupEnd(b,plain)-2);
  check(pair.slice(0,2).join("")==="None,",pair);
  const bang=top(b,"if",plain),open=top(b,"{",bang),end=groupEnd(b,open);
  const mac=b.slice(groupEnd(b,top(b,"{",open+1)),end-1);
  const other=groupEnd(b,top(b,"{",end))+1;
  const path=b.slice(other+1,groupEnd(b,other)-1);
  const finish=b.slice(top(b,"let",other),top(b,";",groupEnd(b,other)+1)+1);
  const init=mac.slice(0,top(mac,";",top(mac,";")+1)+1);
  check(b[other]==="{" && b[open+1]==="if" && b.slice(-4).join("")==="maybe_recover_from_bad_qpath(expr)",b);
  function make(tuple:Tokens) {
    check(tuple[0]==="(" && groupEnd(tuple,0)===tuple.length,tuple);
    const args=parts(tuple.slice(1,-1));
    check(args.length===2 && finish.join("")==="letexpr=self.mk_expr(span,kind);",finish);
    return ["    span = "+expression(args[0])+";","    kind = "+expression(args[1])+";"];
  }
  return {
    body:[...b.slice(top(b,"let",1),q),...b.slice(plain+1,groupEnd(b,plain)-1),";",...b.slice(groupEnd(b,plain)+1,open+1),...mac,"}","else","{",...path,"}",";",...finish,"expr"],
    code:["let qself = null;","let path = "+expression(pair.slice(2))+";",
      "let span, kind;","if ("+expression(b.slice(bang+1,open))+") {",...blockLines(init).map(x=>"    "+x.replace(/Box\.new\((new MacCall.*)\);$/,"$1;")),
      ...make(mac.slice(init.length)),"} else {",...make(path),"}",...blockLines(finish),"return expr;"]
  };
}

function project(name:string,b:Tokens) {
  if(name==="parse_expr_path_start")return pathStart(b);
  if(name==="parse_expr_paren_seq"){
    check(b.join("")==="self.parse_paren_comma_seq(Self::parse_expr).map(|(r,_)|r)",b);
    return {body:b,code:['let [r] = self.parse_paren_comma_seq(parseElement("Expr"));',"return r;"]};
  }
  if(name==="parse_expr_fn_call"){
    const m=top(b,"match"),open=top(b,"{",m),arrow=top(b,"=>",open+1);
    const seq=b.slice(m+1,open),ok=b.slice(arrow+1,top(b,",",arrow+1));
    check(seq.join("")==="self.parse_expr_paren_seq()" && b.slice(open+1,arrow).join("")==="Ok(args)" && ok[0]==="Ok",b);
    const body=["let","args","=",...seq,"?",";",...ok.slice(2,-1)];
    return {body,code:blockLines(body)};
  }
  if(name==="parse_expr_dot_or_call_with"){
    const pos=b.findIndex((v,i)=>v==="OpenParen" && b[i-1]==="::");
    const branch=b.slice(pos-7,groupEnd(b,pos+1));
    check(branch.slice(0,8).join("")==="ifself.token==token::OpenParen" && b.slice(-4).join("")==="Ok(expr)",branch);
    return {body:["loop","{","expr","=",...branch,"else","{","break",";","}",";","}",...b.slice(-4)],
      code:["if (attrs.length) unsupported();","while (self.token.kind === token.OpenParen) {",
        "    expr = "+expression(branch.slice(9,-1))+";","}","return Ok(expr);"]};
  }
  if(name==="parse_expr_dot_or_call"){
    const start=top(b,"("),closure=b.slice(start+1,-1);
    const body=closure.slice(top(closure,"{")+1,-1);
    check(body.join("")==="letbase=this.parse_expr_bottom()?;letspan=this.interpolated_or_expr_span(&base);this.parse_expr_dot_or_call_with(attrs,base,span)",body);
    return {body,code:blockLines(body.join(" ").replace("this . interpolated_or_expr_span ( & base )","this . interpolated_or_expr_span ( base )").split(" "))};
  }
  if(name==="parse_expr_bottom"){
    const call=b.indexOf("parse_expr_path_start");
    const start=b.lastIndexOf("if",call),branch=b.slice(start,groupEnd(b,top(b,"{",start)));
    check(branch.join("")==="ifthis.check_path(){this.parse_expr_path_start()}",branch);
    const block=b.indexOf("parse_expr_block"),guard=b.lastIndexOf("OpenBrace",block);
    const first=b.lastIndexOf("if",guard),open=top(b,"{",first);
    const lo=b.lastIndexOf("lo",first)-1;
    check(b.slice(lo,top(b,";",lo)+1).join("")==="letlo=this.token.span;" &&
      b.slice(first,open).join("")==="ifthis.check(exp!(OpenBrace))",b.slice(lo,open));
    const body=[...b.slice(lo,top(b,";",lo)+1),...b.slice(first,open+1),
      ...b.slice(block-2,groupEnd(b,block+1)),"}","else",...branch];
    const lit=top(b,";",lo)+1,litEnd=groupEnd(b,top(b,"{",lit));
    check(b.slice(lit,litEnd).join("")==="iflettoken::Literal(_)=this.token.kind{this.parse_expr_lit()}",b.slice(lit,litEnd));
    const code=blockLines(body);
    const paren=select(b,"if this.check(exp!(OpenParen)) { this.parse_expr_tuple_parens(restrictions) } else");
    code.splice(1,0,"if (literal(self.token.kind)) return self.parse_expr_lit();","if (self.check(exp.OpenParen)) return self.parse_expr_tuple_parens();");
    const branches:string[]=[],guards:string[]=[];
    for(const keyword of ["If","While","Loop","Match","Return","Continue","Break"]){
      const name="parse_expr_"+keyword.toLowerCase();
      const pos=b.indexOf(name),start=b.lastIndexOf("if",pos);
      const arm=b.slice(start,groupEnd(b,pos+1));
      check(arm.slice(0,arm.indexOf("{")).join("")==="ifthis.eat_keyword(exp!("+keyword+"))",arm);
      branches.push(...arm,"}","else");
      guards.push(
        "if (self.eat_keyword(exp."+keyword+")) return control."+name+"(self, lo);");
    }
    code.splice(3,0,...guards);
    body.splice(body.indexOf("if",1),0,...branches);
    code.push("return self.parse_expr_lit();");
    body.splice(lit-lo,0,...b.slice(lit,litEnd+1),...paren);
    return {body:[...body,...select(b.slice(call),"else { this.parse_expr_lit() }")],code};
  }
  if(name==="eat_token_lit"){
    const start=top(b,"match"),open=top(b,"{",start);
    const at=b.findIndex((v,i)=>i>open && v==="Literal" && b[i-1]==="::")-2;
    const arm=b.slice(at,groupEnd(b,top(b,"{",at)));
    check(arm.join("")==="token::Literal(token_lit)=>{self.bump();Some(token_lit)}" && b.slice(-5).join("")==="_=>None,}",b.slice(at));
    const boolean=select(b,"token::Ident(name, IdentKind::Normal | IdentKind::ForcedKeyword) if name.is_bool_lit() => {self.bump();Some(token::Lit::new(token::Bool,name,None))}");
    const body=[...b.slice(start,open+1),...boolean,...arm,...b.slice(-5)];
    return {body,code:["let name = self.token.non_raw_ident()?.name;",
      "if (name === kw.True || name === kw.False) {","    self.bump();","    return Lit.new(LitKind.Bool, name, null);","}",
      "let token_lit = literal(self.token.kind);","if (token_lit) self.bump();","return token_lit;"]};
  }
  if(name==="parse_opt_token_lit"){
    const body=b.slice(top(b,"let"));
    check(body.join("")==="letspan=self.token.span;self.eat_token_lit().map(|token_lit|(token_lit,span))",body);
    return {body,code:["let span = self.token.span;","let token_lit = self.eat_token_lit();",
      "return token_lit ? { token_lit, span } : null;"]};
  }
  if(name==="parse_token_lit"){
    check(b.join("")==="self.parse_opt_token_lit().ok_or(()).or_else(|()|self.handle_missing_lit(Parser::mk_token_lit_char))",b);
    return {body:b.slice(0,top(b,"or_else")-1),code:["return self.parse_opt_token_lit() ?? unsupported();"]};
  }
  if(name==="parse_literal_maybe_minus"){
    const body=b.slice(top(b,"let",b.indexOf("lo")-1));
    const tuple=top(body,"let",top(body,"minus_present")),end=top(body,";",tuple);
    const branch=top(body,"if",end),open=top(body,"{",branch),last=groupEnd(body,open);
    check(body.slice(tuple,end).join("")==="let(token_lit,span)=self.parse_token_lit()?" &&
      body.slice(last).join("")==="else{Ok(expr)}",body);
    return {body,code:[...blockLines(body.slice(0,tuple)),"let { token_lit, span } = self.parse_token_lit();",
      ...blockLines(body.slice(end+1,last)),...blockLines(body.slice(last+2,-1))]};
  }
  if(name==="parse_expr_lit"){
    const at=top(b,"match"),open=top(b,"{",at);
    const arm=b.slice(top(b,"{",open+1)+1,top(b,";",top(b,"{",open+1)+1)+1);
    check(b.slice(at,open).join("")==="matchself.parse_opt_token_lit()" && arm[1]==="expr",b);
    return {body:[...b.slice(0,at),...rustTokens("let (token_lit, _) = self.parse_opt_token_lit()?;"),...arm,"expr"],
      code:[...blockLines(b.slice(0,at)),"let { token_lit } = self.parse_opt_token_lit() ?? unsupported();",...blockLines(arm),"return expr;"]};
  }
  if(name==="parse_expr_block"){
    const body=b.slice(groupEnd(b,top(b,"{"))),end=top(body,";");
    check(body.slice(0,end).join("")==="let(attrs,blk)=self.parse_block_common(lo,blk_mode,None)?",body);
    return {body,code:["let { attrs, block: blk } = "+expression(body.slice(top(body,"=")+1,end))+";",
      ...blockLines(body.slice(end+1))]};
  }
  if(name==="parse_expr" || name==="parse_expr_in_let"){
    check(b.join("")==="self.current_closure.take();self.parse_expr_res(Restrictions::"+(name==="parse_expr"?"empty()":"IN_LET")+")",b);
    // IN_LET only affects recovery in the selected grammar.
    return {body:b,code:["self.current_closure = null;","return self.parse_expr_assoc(Bound.Unbounded);"]};
  }
  return {body:b,code:blockLines(b).map(line=>line.replace("Box.new<Expr>","Box.new").replace("AttrVec.new()","[]").replace("Default.default()","[]"))};
}

export async function exprFragment(input?:string) {
  const root=resolve(import.meta.dir,"../compiler"),output=resolve(import.meta.dir,"../output");
  const file=resolve(root,"rustc_parse/src/parser/expr.rs"),target=resolve(output,"rustc_parse/src/parser/expr.partial.ts");
  const index=moduleIndex(root,output);
  function path(name:string) {
    const def=index.resolvePath(file,[name]);
    check(def?.file,[name]);
    return modulePath(target,index.target(def.file).replace(/\.ts$/,".partial.ts"));
  }
  const impl=item(rustTokens(input??await Bun.file(file).text()),"impl","Parser");
  const source=["use core::ops::Bound;use rustc_ast::token;use rustc_ast::util::parser::{AssocOp,ExprPrecedence,Fixity};use rustc_ast::{AssignOp,AttrVec,BinOp,BinOpKind,BlockCheckMode,DUMMY_NODE_ID,Expr,ExprKind,Label,MacCall,UnOp};use rustc_errors::PResult;use rustc_span::{Span,Spanned,kw,respan};use thin_vec::ThinVec;use super::{AttrWrapper,Parser,PathStyle,Restrictions,SeqSep,TokenType,Trailing};use crate::exp;",impl.head.join(" ")+" {"];
  for(const name of ["ExprKind","TokenKind","PathStyle","exp"])path(name);
  const out=[
    'import { AttrVec, BlockCheckMode, Label, Option, BlockParser, DUMMY_NODE_ID, Expr, ExprKind, MacCall, token, Lit, LitKind, kw, literal, TokenType, Trailing, SeqSep, AssocOp, Fixity, Bound, ExprPrecedence, Spanned, respan, BinOp, AssignOp, bin_is_comparison, tag, Unary, UnOp, PResult, Span, ThinVec, Parser as Base, PathStyle, exp, Box, Ok, unsupported, parseElement, control } from "'+modulePath(target,resolve(import.meta.dir,"expr"))+'";',
    "","export interface Parser extends BlockParser {}","export class Parser extends Base {",
  ];
  for(const name of ["parse_expr","parse_expr_in_let","parse_expr_paren_seq","parse_expr_dot_or_call","parse_expr_dot_or_call_with","parse_expr_fn_call","parse_expr_bottom","parse_expr_path_start","parse_expr_lit","parse_token_lit","eat_token_lit","parse_opt_token_lit","parse_literal_maybe_minus","parse_expr_block","mk_unary","mk_binary","mk_assign_op","mk_call","mk_expr_with_attrs","mk_expr","mk_unit_expr"]){
    if(name==="parse_expr_dot_or_call")out.push(...assocMethods(impl.body,source));
    const fn=item(impl.body,"fn",name),h=fn.head,start=h.indexOf("fn")+2,end=groupEnd(h,start);
    const params=parts(h.slice(start+1,end-1));
    check(["&self","&mutself"].includes(params.shift()!.join("")),h);
    const args=params.map(p=>p.slice(p[0]==="mut"?1:0).join("").replace(":",": ").replace("ast::","").replace("AttrWrapper","AttrVec"));
    const result=h.slice(end+1).join("").replace(/^PResult<'a,(.*)>$/,"PResult<$1>").replace("(token::Lit,Span)","{ token_lit: Lit, span: Span }").replace("token::Lit","Lit");
    const {body,code}=project(name,fn.body);
    source.push(h.join(" ")+" { "+body.join(" ")+" }");
    out.push("    "+name+"("+args.join(", ")+"): "+result+" {");
    if(code.join("").split("self.").length>3)out.push("        let self = this;");
    else for(let i=0;i<code.length;i++)code[i]=code[i].replaceAll("self.","this.");
    out.push(...code.map(l=>"        "+l),"    }");
  }
  source.push("}");
  const ts=[...out,"}",""].join("\n");
  const report=checkSimilarity("rustc_parse/src/parser/expr.rs 片段",source.join("\n"),ts);
  return {target,report,ts};
}
if(import.meta.main){
  const {target,report,ts}=await exprFragment();
  console.log(report);
  await Bun.write(target,ts);
}
