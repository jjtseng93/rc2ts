import {resolve} from "node:path";
import {item,parts,top} from "./fragment";
import {moduleIndex,modulePath} from "./modules";
import {groupEnd,rustTokens} from "./rust";
import {blockLines,expression} from "./stmt-fragment";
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
    return {body,code:blockLines(body.join(" ").replace("this . interpolated_or_expr_span ( & base )","base . span").split(" "))};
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
    return {body,code:[...blockLines(body),"return unsupported();"]};
  }
  if(name==="parse_expr_block"){
    const body=b.slice(groupEnd(b,top(b,"{"))),end=top(body,";");
    check(body.slice(0,end).join("")==="let(attrs,blk)=self.parse_block_common(lo,blk_mode,None)?",body);
    return {body,code:["let { attrs, block: blk } = "+expression(body.slice(top(body,"=")+1,end))+";",
      ...blockLines(body.slice(end+1))]};
  }
  if(name==="parse_expr"){
    check(b.join("")==="self.current_closure.take();self.parse_expr_res(Restrictions::empty())",b);
    // No attributes, associativity, prefixes or binary operators in this slice.
    return {body:b,code:["self.current_closure = null;","return self.parse_expr_dot_or_call([]);"]};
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
  const source=["use rustc_ast::{AttrVec,DUMMY_NODE_ID,Expr,ExprKind,MacCall};use rustc_ast::token;use rustc_errors::PResult;use rustc_span::Span;use thin_vec::ThinVec;use super::{Parser,AttrWrapper,Restrictions};use super::path::PathStyle;",impl.head.join(" ")+" {"];
  for(const name of ["ExprKind","TokenKind","PathStyle","exp"])path(name);
  const out=[
    'import { AttrVec, BlockCheckMode, Label, Option, BlockParser, DUMMY_NODE_ID, Expr, ExprKind, MacCall, token, PResult, Span, ThinVec, Parser as Base, PathStyle, exp, Box, Ok, unsupported, parseElement } from "'+modulePath(target,resolve(import.meta.dir,"expr"))+'";',
    "","export interface Parser extends BlockParser {}","export class Parser extends Base {",
  ];
  for(const name of ["parse_expr","parse_expr_paren_seq","parse_expr_dot_or_call","parse_expr_dot_or_call_with","parse_expr_fn_call","parse_expr_bottom","parse_expr_path_start","parse_expr_block","mk_call","mk_expr_with_attrs","mk_expr","mk_unit_expr"]){
    const fn=item(impl.body,"fn",name),h=fn.head,start=h.indexOf("fn")+2,end=groupEnd(h,start);
    const params=parts(h.slice(start+1,end-1));
    check(["&self","&mutself"].includes(params.shift()!.join("")),h);
    const args=params.map(p=>p.slice(p[0]==="mut"?1:0).join("").replace(":",": ").replace("ast::","").replace("AttrWrapper","AttrVec"));
    const result=h.slice(end+1).join("").replace(/^PResult<'a,(.*)>$/,"PResult<$1>");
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
