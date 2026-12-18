import {resolve} from "node:path";
import {item,matchArms,parts,top} from "./fragment";
import {moduleIndex,modulePath} from "./modules";
import {groupEnd,rustTokens} from "./rust";
import {checkSimilarity} from "./similarity";

type Tokens=string[];
function check(ok:unknown,t:Tokens):asserts ok {
  if(!ok) throw SyntaxError("不支援的陳述式語法 "+t.slice(0,30).join(" "));
}

function expression(t:Tokens):string {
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
  return t.join("").replaceAll("::",".").replace(/^None$/,"null");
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

function render(fn:ReturnType<typeof item>,source:string[]) {
  const {head}=fn,name=head[1],end=groupEnd(head,2);
  const body=name==="parse_stmt_mac"?macroBody(fn.body):fn.body;
  const params=parts(head.slice(3,end-1)),receiver=params.shift()!.join("");
  check(receiver==="&self" || receiver==="&mutself",head);
  const args=params.map(p=>{
    check(p[1]===":",p);
    return p[0]+": "+p.slice(2).join("").replace(/^ast::/,"");
  });
  const result=head.slice(end+1).join("").replace(/^PResult<'a,(.*)>$/,"$1");
  const lines=[(name.startsWith("mk_")?"public ":"")+name+"("+args.join(", ")+"): "+result+" {"];
  if(body.includes("self")) lines.push("    let self = this;");
  for(const stmt of parts(body,";")) {
    if(stmt[0]==="let") {
      check(stmt[2]==="=",stmt);
      lines.push("    let "+stmt[1]+" = "+expression(stmt.slice(3))+";");
    } else lines.push("    return "+expression(stmt)+";");
  }
  source.push(head.join(" ")+" { "+body.join(" ")+" }");
  return [...lines,"}"].join("\n").replace(/^/gm,"    ");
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
  const source=["use rustc_ast::token::{self,Delimiter};use rustc_ast::{self as ast,AttrVec,Block,BlockCheckMode,DUMMY_NODE_ID,MacCall,MacCallStmt,MacStmtStyle,Stmt,StmtKind};",
    "use rustc_errors::PResult;use rustc_span::Span;use thin_vec::ThinVec;use super::Parser;",impl.head.join(" ")+" {"];
  const out=[
    'import { TokenKind as token, Delimiter } from "'+path("TokenKind","Delimiter")+'";',
    'import { Path, AttrVec, Block, BlockCheckMode, MacCall, MacCallStmt, MacStmtStyle, Stmt, StmtKind } from "'+
      path("MacCall","MacCallStmt","Block","Stmt","StmtKind","MacStmtStyle","BlockCheckMode")+'";',
    'import { DUMMY_NODE_ID, Span, ThinVec, Box, Ok, matches, unsupported } from "'+modulePath(target,resolve(import.meta.dir,"ast"))+'";',
    'import { Parser as Base } from "'+path("PathStyle")+'";',"","export class Parser extends Base {",
  ];
  for(const name of ["parse_stmt_mac","mk_block","mk_stmt"]) {
    const i=impl.body.findIndex((v,i)=>v==="fn" && impl.body[i+1]===name);
    if(impl.body.slice(i-4,i).join("")==="pub(super)") source.push("pub(super)");
    out.push(render(item(impl.body,"fn",name),source));
  }
  source.push("}");
  const ts=[...out,"}",""].join("\n");
  const report=checkSimilarity("rustc_parse/src/parser/stmt.rs 片段",source.join("\n"),ts);
  return {target,report,ts};
}

if(import.meta.main) {
  const {target,ts,report}=await stmtFragment();
  console.log(report);
  await Bun.write(target,ts);
}
