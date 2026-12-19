import {resolve} from "node:path";
import {item,matchArms,parts,top} from "./fragment";
import {moduleIndex,modulePath} from "./modules";
import {groupEnd,rustTokens} from "./rust";
import {localMethods} from "./local-fragment";
import {select} from "./projection";
import {unitEnum} from "./unit-enum";
import {checkSimilarity} from "./similarity";

type Tokens=string[];
function check(ok:unknown,t:Tokens):asserts ok {
  if(!ok) throw SyntaxError("不支援的陳述式語法 "+t.slice(0,30).join(" "));
}

export function expression(t:Tokens):string {
  if(t[0]==="exp" && t[1]==="!") return "exp."+t[3];
  if(/^self\.token==token::(Eof|CloseBrace)$/.test(t.join(""))) return "self.token.kind === token."+t.at(-1);
  if(t.join("")==="(attrs,tail)") return "{ attrs, block: tail }";
  if(t.at(-1)==="?") return expression(t.slice(0,-1));
  if(t[0]==="match") {
    const start=top(t,"{"),arms=matchArms(t.slice(start+1,-1));
    check(arms.length===2 && arms[1].pattern.join("")==="_",t);
    return expression(t.slice(1,start))+" === "+expression(arms[0].pattern)+" ? "+
      expression(arms[0].value)+" : "+expression(arms[1].value);
  }
  if(t[0]==="if") {
    const open=top(t,"{");
    check(groupEnd(t,open)===t.length,t);
    return expression(t.slice(1,open))+"\n    ? "+expression(t.slice(open+1,-1))+" : unsupported()";
  }
  for(const op of ["||","&&","=="]) {
    const at=top(t,op);
    if(at<t.length) return expression(t.slice(0,at))+" "+(op==="=="?"===":op)+" "+expression(t.slice(at+1));
  }
  if(t[0]==="!") return "!"+expression(t.slice(1));
  if(t[0]==="matches") {
    const args=parts(t.slice(3,-1));
    check(args.length===2 && parts(args[1],"|").length===2,t);
    return "matches("+[args[0],...parts(args[1],"|")].map(expression).join(", ")+")";
  }
  if(t[0]==="(" && groupEnd(t,0)===t.length) return "("+expression(t.slice(1,-1))+")";
  const start=top(t,"(");
  if(start<t.length) {
    check(groupEnd(t,start)===t.length,t);
    const callee=expression(t.slice(0,start)),args=parts(t.slice(start+1,-1));
    if(callee.endsWith(".to")) return "Span.to("+callee.slice(0,-3)+", "+expression(args[0])+")";
    const ty=callee==="Box.new" && args[0][1]==="{" && args[0][0]!=="MacCall"?"<"+args[0][0]+">":"";
    return callee+ty+"("+args.map(expression).join(", ")+")";
  }
  if(t[1]==="{") {
    check(groupEnd(t,1)===t.length,t);
    const fields=parts(t.slice(2,-1));
    const values=fields.map(p=>p.length===1?p[0]:expression(p.slice(2)));
    if(t[0]==="MacCall" || t[0]==="Stmt") {
      const order=t[0]==="MacCall"?["path","args"]:["id","kind","span"];
      check(order.length===fields.length && fields.every((p,i)=>p[0]===order[i]),t);
      return "new "+t[0]+"("+values.join(", ")+")";
    }
    return "{ "+fields.map((p,i)=>p.length===1?p[0]:p[0]+": "+values[i]).join(", ")+" }";
  }
  check(t.length && t.every(v=>/^(?:\w+|::|\.)$/.test(v)),t);
  return t.join("").replaceAll("::",".").replace(/^None$/,"null").replace(/^this\./,"self.");
}

// The raw source stream has no invisible macro substitutions. Leave expression
// continuations to the expression parser once that branch has been translated.
function macroBody(body:Tokens) {
  const start=top(body,"if"),open=top(body,"{",start),end=groupEnd(body,open);
  check(body[end]==="else" && body[end+1]==="{",body);
  const condition=body.slice(start,open);
  const invisible=rustTokens("| token::CloseInvisible(InvisibleOrigin::MetaVar(MetaVarKind::Stmt))");
  check(condition.slice(-invisible.length-1,-1).join("")===invisible.join(""),condition);
  condition.splice(-invisible.length-1,invisible.length);
  return [...body.slice(0,start),...condition,...body.slice(open,end),...body.slice(groupEnd(body,end+1))];
}

// Select the ordinary source-file branches, without error recovery, macro
// substitutions or attribute capture.
function project(name:string,b:Tokens) {
  const blockEnd=(from:number)=>groupEnd(b,top(b,"{",from));
  if(name==="parse_stmt_mac") return macroBody(b);
  if(name==="parse_block") {
    const cond=top(b,"if"),open=top(b,"{",cond),end=blockEnd(cond);
    const error=top(b,"error_on_forbidden_inner_attr",open+1)-2;
    check(b.slice(cond,open).join("")==="iflet[..,last]=&*attrs" &&
      b.slice(error,end-1).join("").includes("InnerAttrForbiddenReason::InCodeBlock") &&
      b.slice(error,error+8).join("")==="self.error_on_forbidden_inner_attr(last.span,",b);
    return [...b.slice(0,open+1),...b.slice(error,error+7),")",";",...b.slice(end-1)];
  }
  if(name==="error_outer_attrs") {
    const empty=blockEnd(0),last=top(b,";",empty)+1,err=top(b,"Err",last);
    const open=top(b,"{",err+2);
    check(b.slice(0,empty).join("")==="ifattrs.is_empty(){returnOk(());}" &&
      b.slice(empty,last).join("")==="letattrs=attrs.take_for_recovery(self.psess);" &&
      b.slice(last,open).join("")==="letlast=attrs.last().unwrap();Err(iflast.is_doc_comment()" &&
      b.slice(open+1,groupEnd(b,open)-1).join("")===
        "self.dcx().create_err(diagnostics::DocCommentDoesNotDocumentAnything{span:last.span,missing_comma:None,})",b);
    return [...b.slice(0,empty),...b.slice(last,err+2),...b.slice(open+1,groupEnd(b,open)-1),")"];
  }
  if(name==="parse_block_common") {
    const brace=top(b,"if",blockEnd(0)),start=top(b,"match",brace),open=top(b,"{",start),end=groupEnd(b,open);
    const arms=matchArms(b.slice(open+1,end-1));
    check(arms.length===2 && arms[1].pattern.join("")==="None",b);
    return [...b.slice(brace,start),...arms[1].value,...b.slice(end)];
  }
  if(name==="parse_block_tail") {
    const loop=top(b,"while"),open=top(b,"{",loop),end=blockEnd(open+1);
    const start=top(b,"match",end),arms=top(b,"{",start),last=groupEnd(b,arms);
    check(b.slice(start-3,start).join("")==="letstmt=" && b.slice(arms,last).join("").includes("Ok(stmt)=>stmt,"),b);
    return [...b.slice(0,top(b,";")+1),...b.slice(loop,end),...b.slice(start-3,start),...b.slice(start+1,arms),...b.slice(last)];
  }
  if(name==="parse_full_stmt") {
    const start=blockEnd(0),match=top(b,"match",start),open=top(b,"{",match),end=groupEnd(b,open);
    const arms=matchArms(b.slice(open+1,end-1)).filter(a=>a.pattern.includes("MacCall") || a.pattern.includes("Empty"));
    check(arms.length===2 && arms[0].value.join("")==="{}" && arms[1].value.join("")==="eat_semi=false",b);
    return [...b.slice(start,open+1),...arms.flatMap(a=>a.tokens),...b.slice(end-1)];
  }
  if(name==="parse_stmt_path_start") {
    const closure=top(b,"("),content=b.slice(closure+1,groupEnd(b,closure)-1);
    const open=top(content,"{"),end=groupEnd(content,top(content,"{",open+1));
    check(content.slice(0,open).join("")==="None,attrs,ForceCollect::No,|this,attrs|",content);
    check(b.slice(-6).join("")==="{Ok(stmt)}",b);
    // No struct literals. Retain the final statement
    // constructor, skipping the temporary statement with DUMMY_SP.
    const plain=groupEnd(content,top(content,"{",end))+1;
    const init=content.slice(plain+1,groupEnd(content,plain)-1);
    const call=content.indexOf("parse_expr_dot_or_call_with",plain);
    const finish=b.indexOf("mk_stmt");
    const last=b.lastIndexOf("mk_stmt");
    check(init.slice(0,6).join("")==="lethi=this.prev_token" && call>0 && last>finish,content.slice(end));
    const lo=top(init,";")+1;
    const tail=[...init.slice(0,lo),"let","expr","=",...init.slice(lo),";",
      "let","expr","=",...content.slice(call-2,groupEnd(content,call+1)),"?",";",
      ...b.slice(last-4,groupEnd(b,last+1)+1)];
    return [...b.slice(0,closure+1),...content.slice(0,end),...tail,"}",")","?",";",...b.slice(-5,-1)];
  }
  if(name==="parse_stmt_without_recovery") {
    const attrs=top(b,"attrs")-1,first=top(b,"if"),guard=top(b,"check_path")-3;
    const open=top(b,"{",guard),end=groupEnd(b,open);
    const semi=b.findIndex((v,i)=>i>end && v==="if" && b.slice(i,i+8).join("")==="ifself.eat(exp!(");
    check(b[attrs]==="let" && b[guard]==="if" && semi>0 && b[semi+8]==="Semi",b);
    const args=top(b,"(",open+1),close=groupEnd(b,args);
    const closure=b.slice(args+1,close-1),inner=top(closure,"{");
    check(closure.slice(inner+1,inner+6).join("")==="Ok((this.",closure);
    const call=closure.slice(inner+4,top(closure,",",inner+4));
    check(call[2]==="parse_stmt_path_start",call);
    const fallback=b.slice(blockEnd(semi)+2,groupEnd(b,blockEnd(semi)+1)-1);
    const mk=fallback.lastIndexOf("mk_stmt")-2;
    const at=fallback.indexOf("parse_expr_res_after_attrs");
    const parse=fallback.slice(at-2,groupEnd(fallback,at+1)+1);
    check(parse.join("")==="this.parse_expr_res_after_attrs(restrictions,attrs)?" && mk>0,fallback);
    const closeBrace=fallback.slice(0,groupEnd(fallback,top(fallback,"{")));
    check(closeBrace.join("")==="ifself.token==token::CloseBrace{self.error_outer_attrs(attrs.clone())?;}",fallback);
    const block=[...closeBrace,"let","e","=",...parse,";",...fallback.slice(mk)];
    return [...b.slice(0,top(b,";")+1),...b.slice(attrs,first),...b.slice(guard,top(b,"&&",top(b,"&&",guard)+1)),
      "{",...call,"}","else",...b.slice(semi,blockEnd(semi)),"else","{",...block,"}"];
  }
  return b;
}

export function blockLines(t:Tokens,tail=true):string[] {
  const out:string[]=[];
  for(let i=0;i<t.length;) {
    if(t[i]==="if" && t[i+1]==="let") {
      const open=top(t,"{",i),end=groupEnd(t,open);
      check(t.slice(i,open).join("")==="iflet[..,last]=&*attrs",t.slice(i));
      out.push("if (attrs.length) {","    let last = attrs[attrs.length - 1];",
        "    "+expression(t.slice(open+1,end-2)).replace("self.","self.psess.")+";","}");
      i=end;
      continue;
    }
    if(t[i]==="match") {
      const start=top(t,"{",i),end=groupEnd(t,start);
      check(t.slice(i,start).join("")==="match&mutstmt.kind",t);
      const arms=matchArms(t.slice(start+1,end-1));
      const tests=parts(arms[1].pattern,"|").map(p=>'stmt.kind.tag === "'+p[2]+'"');
      out.push("if ("+tests.join(" || ")+") "+arms[1].value.join(" ")+";");
      i=end;
      continue;
    }
    if(t[i]==="if" || t[i]==="while") {
      const start=top(t,"{",i),end=groupEnd(t,start);
      const body=blockLines(t.slice(start+1,end-1),tail);
      out.push(t[i]+" ("+expression(t.slice(i+1,start))+") {",...body.map(v=>"    "+v),"}");
      i=end;
      if(t[i]==="else") {
        i++;
        if(t[i]==="{"){
          const last=groupEnd(t,i);
          out.push(...blockLines(t.slice(i+1,last-1)));
          i=last;
        }
      }
      continue;
    }
    const end=top(t,";",i),stmt=t.slice(i,end);
    i=end+1;
    const at=top(stmt,"=");
    if(stmt[0]==="let") {
      const lhs=stmt.slice(stmt[1]==="mut"?2:1,at),rhs=stmt.slice(at+1);
      if(rhs[2]==="collect_tokens") {
        const closure=rhs.slice(4,-2),open=top(closure,"{");
        check(closure.slice(-1)[0]==="}",closure);
        out.push("let "+lhs[0]+" = (() => {",...blockLines(closure.slice(open+1,-1)).map(l=>"    "+l),"})();");
        continue;
      }
      // Operators still require the expression parser.
      if(rhs[2]==="parse_expr_res_after_attrs") out.push("let "+lhs[0]+" = self.parse_expr();");
      else if(lhs[0]==="expr" && rhs[2]==="parse_expr_dot_or_call_with") out.push("expr = "+expression(rhs)+";");
      else if(lhs.join("")==="(attrs,block)") out.push("let { attrs, block } = "+expression(rhs)+";");
      else if(rhs.join("")==="ThinVec::new()") out.push("let "+lhs.join("")+" = [];");
      else if(rhs.join("")==="self.parse_outer_attributes()?" && lhs.join("")==="attrs")
        out.push("let { attrs } = "+expression(rhs)+";");
      else out.push("let "+lhs.join("")+" = "+expression(rhs)+";");
    } else if(stmt[0]==="return") {
      if(stmt[1]==="Ok" && stmt[3]==="(") {
        const tuple=parts(stmt.slice(4,-2));
        check(tuple.length===3 && tuple[1][0]==="Trailing" && tuple[2][0]==="UsePreAttrPos",stmt);
        out.push("return Ok("+expression(tuple[0])+");");
      } else if(stmt[3]==="error_block_no_opening_brace") out.push('throw SyntaxError("expected opening brace");');
      else out.push("return "+expression(stmt.slice(1))+";");
    } else if(stmt.join("")==="self.current_closure.take()") out.push("self.current_closure = null;");
    else if(stmt.join("")==="self.error_outer_attrs(attrs.clone())?") out.push("self.error_outer_attrs(attrs);");
    else if(at<stmt.length) out.push(expression(stmt.slice(0,at))+" = "+expression(stmt.slice(at+1))+";");
    else out.push((end===t.length && tail?"return ":"")+expression(stmt)+";");
  }
  return out;
}


function render(fn:ReturnType<typeof item>,source:string[],visible:boolean) {
  const {head}=fn,start=head.indexOf("fn"),name=head[start+1],end=groupEnd(head,start+2);
  const body=project(name,fn.body);
  const params=parts(head.slice(start+3,end-1)),receiver=params.shift()!.join("");
  check(receiver==="&self" || receiver==="&mutself",head);
  const args=params.map(p=>{
    check(p[1]===":",p);
    return p[0]+": "+p.slice(2).join("").replace(/^ast::/,"").replace(/^bool$/,"boolean").replace("AttrWrapper","AttrVec");
  });
  const result=head.slice(end+1).join("").replace(/^PResult<'a,(.*)>$/,"PResult<$1>")
    .replace("(AttrVec,Box<Block>)","{ attrs: AttrVec, block: Box<Block> }").replace("PResult<()>","PResult<void>");
  const lines=[(visible||start?"public ":"")+name+"("+args.join(", ")+"): "+result+" {"];
  if(body.includes("self") || body.includes("this")) lines.push("let self = this;");
  if(name==="parse_stmt_without_recovery") lines.push("if (self.capture_cfg || force_collect === ForceCollect.Yes) unsupported();");
  if(name==="error_outer_attrs") lines.push("if (!attrs.length) return;",
    "let last = attrs[attrs.length - 1];",
    "if (!last || !(\"span\" in last)) unsupported();",
    "self.psess.emit_err(diagnostics.DocCommentDoesNotDocumentAnything({ span: last.span, missing_comma: null }));");
  else lines.push(...blockLines(body));

  if(name==="parse_full_stmt") lines.splice(3,0,'if (stmt.kind.tag === "Expr" && requiresSemi(stmt.kind.expr) && self.token.kind !== token.Eof && !matches(self.token.kind, token.Semi, token.CloseBrace)) unsupported();');
  if(name==="parse_stmt_without_recovery"){
    const branch=select(fn.body,"if self.token.is_keyword(kw::Let) {","this.expect_keyword(exp!(Let))?;let local = this.parse_local(None,attrs)?;",
      "this.mk_stmt(lo.to(this.prev_token.span),StmtKind::Let(local))","} else");
    body.splice(top(body,"if"),0,...branch);
    lines.splice(lines.findIndex(l=>l.startsWith("if (self.check_path")),0,
      "if (self.eat_keyword(exp.Let)) {","    let local = self.parse_local(null, attrs);",
      "    return self.mk_stmt(Span.to(lo, self.prev_token.span), StmtKind.Let(local));","}");
  }
  if(name==="parse_stmt_path_start"){
    const rest=select(fn.body,"let (expr,_) =","this.parse_expr_assoc_rest(Bound::Unbounded,true,expr)","?;");
    body.splice(top(body,";",body.indexOf("parse_expr_dot_or_call_with"))+1,0,...rest);
    lines.splice(lines.findIndex(l=>l.includes("parse_expr_dot_or_call_with"))+1,0,
      "    expr = self.parse_expr_assoc_rest(Bound.Unbounded, true, expr).expr;");
  }
  if(name==="parse_full_stmt"){
    const branch=select(fn.body,"StmtKind::Let(local) => {","self.expect_semi()","eat_semi=false; }");
    body.splice(body.indexOf("Empty")-2,0,...branch);
    lines.splice(lines.findIndex(l=>l.includes('=== "Empty"')),0,
      'if (stmt.kind.tag === "Let") {',
      '    self.expect(exp.Semi);',
      '    eat_semi = false;','}');
  }
  source.push(head.join(" ")+" { "+body.join(" ")+" }");
  return [lines[0],...lines.slice(1).map(l=>"    "+l),"}"].join("\n").replace(/^/gm,"    ");
}

export async function stmtFragment(input?:string) {
  const root=resolve(import.meta.dir,"../compiler"),output=resolve(import.meta.dir,"../output");
  const file=resolve(root,"rustc_parse/src/parser/stmt.rs"),target=resolve(output,"rustc_parse/src/parser/stmt.partial.ts");
  const index=moduleIndex(root,output);
  function path(...names:string[]) {
    const def=index.resolvePath(file,[names[0]]);
    check(def?.file && names.every(n=>index.resolvePath(file,[n])?.file===def.file),names);
    return modulePath(target,index.target(def.file).replace(/\.ts$/,".partial.ts"));
  }
  const t=rustTokens(input??await Bun.file(file).text()),impl=item(t,"impl","Parser");
  const source=["use rustc_ast::token::{self,Delimiter};use core::ops::Bound;use rustc_ast::{self as ast,AttrVec,Block,BlockCheckMode,DUMMY_NODE_ID,Expr,Local,LocalKind,MacCall,MacCallStmt,MacStmtStyle,Stmt,StmtKind};",
    "use rustc_errors::PResult;use rustc_span::Span;use thin_vec::ThinVec;use super::{AttrWrapper,ForceCollect,Parser,Trailing,UsePreAttrPos};use super::path::PathStyle;use super::pat::{PatternLocation,RecoverComma};use super::diagnostics::AttemptLocalParseRecovery;use crate::diagnostics;use crate::exp;",impl.head.join(" ")+" {"];
  const out=[
    'import { TokenKind as token, Delimiter } from "'+path("TokenKind","Delimiter")+'";',
    'import { Path, AttrVec, Block, BlockCheckMode, Expr, ExprKind, Local, LocalKind, Ty, MacCall, MacCallStmt, MacStmtStyle, Stmt, StmtKind } from "'+
      path("MacCall","MacCallStmt","Block","Stmt","StmtKind","MacStmtStyle","BlockCheckMode")+'";',
    'import { DUMMY_NODE_ID, Span, ThinVec, Box, Option, PResult, Ok, matches, unsupported, requiresSemi, diagnostics } from "'+modulePath(target,resolve(import.meta.dir,"ast"))+'";',
    'import { PathStyle } from "'+path("PathStyle")+'";',
    'import { Parser as Base, PatternLocation, RecoverComma } from "./pat.partial";',
    'import { Bound } from "../../../../src/expr";',
    'import { ForceCollect } from "'+path("ForceCollect")+'";',
    'import { AttemptLocalParseRecovery } from "'+path("AttemptLocalParseRecovery")+'";',
    'import { exp } from "'+path("exp")+'";',"","export interface Parser { parse_ty(): Ty }","export class Parser extends Base {",
  ];
  for(const name of ["parse_stmt_without_recovery","parse_stmt_path_start","error_outer_attrs","parse_stmt_mac","parse_block",
    "parse_inner_attrs_and_block","parse_block_common","parse_block_tail","parse_full_stmt","mk_block","mk_stmt"]) {
    if(name==="parse_block")out.push(...localMethods(impl.body,source,expression));
    const i=impl.body.findIndex((v,i)=>v==="fn" && impl.body[i+1]===name);
    const visible=impl.body.slice(i-4,i).join("")==="pub(super)";
    if(visible) source.push("pub(super)");
    out.push(render(item(impl.body,"fn",name),source,visible));
  }
  source.push("}");
  const ts=[...out,"}",""].join("\n");
  const report=checkSimilarity("rustc_parse/src/parser/stmt.rs 片段",source.join("\n"),ts);
  return {target,report,ts};
}

export async function diagnosticsFragment() {
  const path="rustc_parse/src/parser/diagnostics",name="AttemptLocalParseRecovery";
  const file=resolve(import.meta.dir,"../compiler",path+".rs"),target=resolve(import.meta.dir,"../output",path+".partial.ts");
  const def=item(rustTokens(await Bun.file(file).text()),"enum",name);
  const ts=unitEnum(name,parts(def.body).map(p=>{
    check(p.length===1,p);
    return {name:p[0],docs:[]};
  }))+"\n";
  const report=checkSimilarity(path+".rs 片段",def.tokens.join(" "),ts);
  return {target,report,ts};
}

if(import.meta.main) {
  for(const {target,ts,report} of [await diagnosticsFragment(),await stmtFragment()]) {
    console.log(report);
    await Bun.write(target,ts);
  }
}
