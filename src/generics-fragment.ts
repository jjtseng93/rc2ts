import {resolve} from "node:path";
import {item,parts,top} from "./fragment";
import {moduleIndex,modulePath} from "./modules";
import {groupEnd,rustTokens} from "./rust";
import {checkSimilarity} from "./similarity";

type Tokens=string[];
function check(ok:unknown,t:Tokens):asserts ok {
  if(!ok)throw SyntaxError("不支援的泛型語法 "+t.slice(0,28).join(" "));
}

// Keep the tests for optional syntax. The unselected branches must reject
// input until their own parsers have been translated.
function project(name:string,body:Tokens) {
  const b=body.slice();
  function omit(start:number,expected:string) {
    const open=top(b,"{",start);
    check(b.slice(start,open).join("")===expected,b.slice(start));
    b.splice(open+1,groupEnd(b,open)-open-2);
  }
  if(name==="parse_generics") {
    omit(0,"ifself.eat_noexpect(&token::PathSep)");
    const start=top(b,"let");
    check(b.slice(start,top(b,";",start)).join("")==="letspan_lo=self.token.span",b);
    b.splice(start,top(b,";",start)+1-start);
    omit(top(b,"if",start),"ifself.eat_lt()");
  } else if(name==="parse_contract_requires" || name==="parse_contract_ensures") {
    check(b[0]==="Ok" && b[1]==="(" && b.at(-1)===")",b);
    const keyword=name.endsWith("requires")?"ContractRequires":"ContractEnsures";
    omit(2,"ifself.eat_keyword_noexpect(exp!("+keyword+").kw)");
  } else if(name==="parse_where_clause_common") {
    const open=top(b,"{");
    check(b.slice(0,open).join("")==="if!self.eat_keyword(exp!(Where))",b);
    b.length=groupEnd(b,open);
  }
  return b;
}

function expr(t:Tokens):string {
  const raw=t.join("");
  if(t[0]==="if") {
    const open=top(t,"{"),after=groupEnd(t,open);
    check(t[after]==="else" && groupEnd(t,after+1)===t.length,t);
    const yes=after===open+2?"err()":expr(t.slice(open+1,after-1));
    return expr(t.slice(1,open))+" ? "+yes+" : "+expr(t.slice(after+2,-1));
  }
  if(raw==="ThinVec::new()" || raw==="Default::default()")return "ThinVec.new()";
  if(raw.endsWith(".shrink_to_hi()"))return "Span.shrink_to_hi("+expr(t.slice(0,-4))+")";
  if(raw.endsWith(".is_none()"))return expr(t.slice(0,-4))+" === None";
  if(t[0]==="!" || t[0]==="&")return (t[0]==="!"?"!":"")+expr(t.slice(1));
  if(t.at(-1)==="?")return expr(t.slice(0,-1));
  const and=top(t,"&&");
  if(and<t.length)return expr(t.slice(0,and))+" && "+expr(t.slice(and+1));
  const map=top(t,"map");
  if(map<t.length) {
    check(t.slice(map-1).join("")===".map(|(clause,_)|clause)",t);
    return expr(t.slice(0,map-1))+"[0]";
  }
  if(t[0]==="exp" && t[1]==="!")return "exp."+t[3]+t.slice(5).join("");
  if(t[0]==="(" && groupEnd(t,0)===t.length)return "["+parts(t.slice(1,-1)).map(expr).join(", ")+"]";
  const call=top(t,"(");
  if(call<t.length && groupEnd(t,call)===t.length) {
    const arg=t.slice(call+1,-1);
    const ty=arg[0]==="ast" && arg[3]==="{"?"<ast."+arg[2]+">":"";
    return expr(t.slice(0,call))+ty+"("+parts(t.slice(call+1,-1)).map(expr).join(", ")+")";
  }
  const open=top(t,"{");
  if(open<t.length) {
    check(groupEnd(t,open)===t.length,t);
    return "{ "+parts(t.slice(open+1,-1)).map(p=>{
      check(p.length===1 || p[1]===":",p);
      return p[0]+(p.length===1?"":": "+expr(p.slice(2)));
    }).join(", ")+" }";
  }
  check(/^[\w.:]+$/.test(raw),t);
  return raw.replace(/^self\./,"this.").replaceAll("::",".");
}

function render(b:Tokens) {
  const lines:string[]=[];
  for(let i=0;i<b.length;) {
    const start=b[i]==="if"?top(b,"{",i):-1;
    const after=start<0?-1:groupEnd(b,start);
    if(after>=0 && after<b.length && b[after]!=="else") {
      check(groupEnd(b,start)===start+2,b);
      lines.push("if ("+expr(b.slice(i+1,start))+") err();");
      i=start+2;
    } else if(b[i]==="let") {
      const end=top(b,";",i),eq=top(b,"=",i);
      lines.push("let "+expr(b.slice(i+1,eq))+" = "+expr(b.slice(eq+1,end))+";");
      i=end+1;
    } else {
      const open=start;
      if(after===b.length) {
        check(b[open+1]==="return" && b.at(-2)===";",b);
        lines.push("if ("+expr(b.slice(i+1,open))+") return "+expr(b.slice(open+2,-2))+";","return err();");
      } else lines.push("return "+expr(b.slice(i))+";");
      break;
    }
  }
  return lines;
}

export async function genericsFragment(input?:string) {
  const root=resolve(import.meta.dir,"../compiler"),output=resolve(import.meta.dir,"../output");
  const path="rustc_parse/src/parser/generics",file=resolve(root,path+".rs"),target=resolve(output,path+".partial.ts");
  const index=moduleIndex(root,output);
  function from(name:string) {
    const def=index.resolvePath(file,name.split("::"));
    check(def?.file,[name]);
    return modulePath(target,index.target(def.file).replace(/\.ts$/,".partial.ts"));
  }
  const impl=item(rustTokens(input??await Bun.file(file).text()),"impl","Parser");
  const source=["use rustc_ast::{self as ast,WhereClause,token};use rustc_errors::PResult;use rustc_span::{Ident,Span};use thin_vec::ThinVec;use super::Parser;use crate::exp;",impl.head.join(" ")+" {"];
  const support=modulePath(target,resolve(import.meta.dir,"parser"));
  // Verify the bindings supplied by the shared parser imports before using them.
  for(const [name,path] of Object.entries({
    "WhereClause":"rustc_ast/src/ast","ast::FieldDef":"rustc_ast/src/ast",
    "token::TokenKind":"rustc_ast/src/token","super::stmt":"rustc_parse/src/parser/stmt",
    "exp":"rustc_parse/src/parser/token_type",
  })) check(from(name)===modulePath(target,resolve(output,path+".partial.ts")),[name]);
  const out=[
    'import { ast, WhereClause, FieldDef, token, PResult, Ident, Span, ThinVec, Parser as Base, exp, Option, Box, Ok, Some, None, err } from "'+support+'";',
    "","export class Parser extends Base {",
  ];
  for(const name of ["parse_generics","parse_contract","parse_contract_requires","parse_contract_ensures","parse_where_clause","parse_where_clause_common"]) {
    const {head,body}=item(impl.body,"fn",name);
    const b=project(name,body),open=top(head,"("),end=groupEnd(head,open);
    const args=parts(head.slice(open+1,end-1));
    check(args.shift()?.join("")==="&mutself",head);
    const pos=impl.body.findIndex((v,i)=>v==="fn" && impl.body[i+1]===name);
    const visible=impl.body.slice(pos-4,pos).join("")==="pub(super)";
    source.push((visible?"pub(super) ":"")+head.join(" ")+" { "+b.join(" ")+" }");
    const type=(t:Tokens)=>t.join("").replace("PResult<'a,","PResult<").replace(/(?:rustc_ast|ast)::/g,"ast.")
      .replace("ast.FieldDef","FieldDef").replace("(","[").replace(")","]");
    out.push("    "+(visible?"public ":"")+name+"("+args.map(type).join(", ")+"): "+type(head.slice(end+1))+" {",
      ...render(b).map(l=>"        "+l),"    }","");
  }
  source.push("}");
  const ts=[...out,"}",""].join("\n");
  const report=checkSimilarity(path+".rs 片段",source.join("\n"),ts);
  return {target,ts,report};
}
if(import.meta.main) {
  const {target,ts,report}=await genericsFragment();
  console.log(report);
  await Bun.write(target,ts);
}
