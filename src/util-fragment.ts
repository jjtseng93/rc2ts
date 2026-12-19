import {resolve} from "node:path";
import {item,parts,top} from "./fragment";
import {groupEnd,rustTokens} from "./rust";
import {modulePath} from "./modules";
import {macroUses} from "./mbe-fragment";
import {checkSimilarity} from "./similarity";

function check(ok:unknown,t:string[]):asserts ok {
  if(!ok)throw SyntaxError("不支援的巨集字串轉換 "+t.slice(0,32).join(" "));
}

export async function utilFragment(input?:string){
  const path="rustc_builtin_macros/src/util",file=resolve(import.meta.dir,"../compiler",path+".rs"),target=resolve(import.meta.dir,"../output",path+".partial.ts");
  const t=rustTokens(input??await Bun.file(file).text());
  const source=macroUses(t,["Diag","ErrorGuaranteed","ExpandResult","ExtCtxt","Span","Symbol"]);
  const out=['import { Diag, ErrorGuaranteed, ExpandResult, ExtCtxt, Span, Symbol, ast, Result, Ok, Box, bool, str } from "'+modulePath(target,resolve(import.meta.dir,"builtin"))+'";',""];
  function alias(name:string){
    const pos=t.findIndex((v,i)=>v===name && t[i-1]==="type");
    check(t[pos-1]==="type",t.slice(pos-1));
    const tokens=t.slice(pos-1,top(t,";",pos)+1);
    source.push(tokens.join(" "));
    const ty=tokens.slice(tokens.indexOf("=")+1).join("").replaceAll("<'a>","").replace("(","[").replace(")","]").replaceAll(",",", ");
    out.push("export type "+name+" = "+ty,"");
  }
  alias("ExprToSpannedStringResult");
  const def=item(t,"struct","ExprToSpannedString");
  source.push(def.tokens.join(" "));
  out.push("export type ExprToSpannedString = {");
  for(const field of parts(def.body)){
    check(field[0]==="pub" && field[2]===":",field);
    out.push("    "+field[1]+": "+field.slice(3).join("").replaceAll("::",".").replace("(","[").replace(")","]").replace(",",", ")+",");
  }
  out.push("}","");
  alias("UnexpectedExprKind");
  // Only direct literals reach this projection. Nested macros require eager expansion.
  const fn=item(t,"fn","expr_to_spanned_string"),b=fn.body;
  const m=b.indexOf("match"),open=top(b,"{",m),inner=top(b,"{",open+1),arm=top(b,"{",inner+1),end=groupEnd(b,arm);
  check(b.slice(m,arm).join("")==="matchexpr.kind{ast::ExprKind::Lit(token_lit)=>matchast::LitKind::from_token_lit(token_lit){Ok(ast::LitKind::Str(s,style))=>",b.slice(m));
  const fields=b.indexOf("{",arm+1),last=groupEnd(b,fields);
  check(b.slice(arm+1,fields).join("")==="returnExpandResult::Ready(Ok(ExprToSpannedString" && b.slice(last,end).join("")==="));}",b.slice(arm,end));
  source.push([...fn.head,"{",...b.slice(m,end),"}","}","}"].join(" "));
  out.push("export function expr_to_spanned_string(","    cx: ExtCtxt,","    expr: Box<ast.Expr>,","    err_msg: str,",
    "): ExpandResult<ExprToSpannedStringResult, void> {",'    if (expr.kind.tag !== "Lit") throw SyntaxError(err_msg);',
    "    let token_lit = expr.kind.lit;","    let lit = ast.LitKind.from_token_lit(token_lit);",
    '    if (lit.tag !== "Str") throw SyntaxError(err_msg);',
    "    let { first: s, second: style } = lit;",
    "    return ExpandResult.Ready(Ok<ExprToSpannedString>({");
  for(const field of parts(b.slice(fields+1,last-1))){
    check(["symbol:s","style","span:expr.span","uncooked_symbol:(token_lit.kind,token_lit.symbol)"].includes(field.join("")),field);
    out.push("        "+field.join("").replace(":",": ").replace("(","[").replace(")","]").replace(",",", ")+",");
  }
  out.push("    }));","}","");
  const ts=out.join("\n");
  const report=checkSimilarity(path+".rs 片段",source.join("\n"),ts);
  return {target,report,ts};
}
if(import.meta.main){
  const {target,report,ts}=await utilFragment();
  console.log(report);
  await Bun.write(target,ts);
}
