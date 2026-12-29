import {resolve} from "node:path";
import {item,parts,top} from "./fragment";
import {groupEnd,rustTokens} from "./rust";
import {macroUses} from "./mbe-fragment";
import {modulePath} from "./modules";
import {checkSimilarity} from "./similarity";

type Tokens=string[];
function check(ok:unknown,t:Tokens):asserts ok {
  if(!ok)throw SyntaxError("不支援的 AST 建構式 "+t.join(" "));
}
const path=(t:Tokens)=>t.join("").replaceAll("::",".");
function expression(t:Tokens):string {
  if(t[0]==="if"){
    const start=t.indexOf("{");
    check(start>1,t);
    const end=groupEnd(t,start);
    check(t[end]==="else"&&t[end+1]==="{"&&groupEnd(t,end+1)===t.length,t);
    return expression(t.slice(1,start))+" ? "+expression(t.slice(start+1,end-1))+" : "+expression(t.slice(end+2,-1));
  }
  if(t[0]==="thin_vec" && t[1]==="!" && t[2]==="[" && groupEnd(t,2)===t.length)
    return "thin_vec("+expression(t.slice(3,-1))+")";
  const start=t.findIndex(v=>v==="(" || v==="{");
  const name=path(start<0?t:t.slice(0,start));
  check(/^\w+(\.\w+)*$/.test(name),t);
  if(start<0)return name;
  check(groupEnd(t,start)===t.length,t);
  const args=parts(t.slice(start+1,-1));
  if(t[start]==="(")return name+"("+args.map(expression).join(", ")+")";
  const values=new Map(args.map(f=>[f[0],expression(f.length===1?f:f.slice(2))]));
  const fields:Record<string,string[]>={
    "ast.Stmt":["id","kind","span"], "ast.Expr":["id","kind","span","attrs","tokens"],
    Path:["span","segments"]
  };
  const order=fields[name];
  if(order){
    check(order.length===values.size && order.every(k=>values.has(k)),t);
    return "new "+name+"("+order.map(k=>values.get(k)).join(", ")+")";
  }
  check(name==="ast.Block" || name==="ast.MethodCall",t);
  return "{ "+Array.from(values,([k,v])=>k===v?k:k+": "+v).join(", ")+" }";
}

function method(fn:ReturnType<typeof item>){
  const {head,body}=fn,open=top(head,"("),end=groupEnd(head,open);
  const args=parts(head.slice(open+1,end-1));
  check(args.shift()?.join("")==="&self" && head[end]==="->",head);
  const decl=args.map(p=>p[0]+": "+path(p.slice(2))).join(", ");
  const out=["    public "+head[open-1]+"("+decl+"): "+path(head.slice(end+1))+" {"];
  if(body.includes("self"))out.push("        let self = this;");
  const statements=parts(body,";");
  for(const stmt of statements.slice(0,-1)){
    check(stmt[0]==="let" && stmt[2]==="=",stmt);
    out.push("        let "+stmt[1]+" = "+expression(stmt.slice(3))+";");
  }
  out.push("        return "+expression(statements.at(-1)!)+";","    }","");
  return out;
}

export async function buildFragment(input?:string){
  const path="rustc_expand/src/build",file=resolve(import.meta.dir,"../compiler",path+".rs"),target=resolve(import.meta.dir,"../output",path+".partial.ts");
  const t=rustTokens(input??await Bun.file(file).text());
  const impl=item(t,"impl","ExtCtxt");
  const source=macroUses(t,["token","AttrVec","BlockCheckMode","Path","UnOp","Ident","Span","Symbol","kw","ThinVec","thin_vec","ExtCtxt"]);
  source.push(impl.head.join(" ")+" {");
  const out=['import { ast, token, bool, AttrVec, BlockCheckMode, Path, UnOp, Ident, Span, Symbol, kw, ThinVec, thin_vec, Base, Box, None } from "'+modulePath(target,resolve(import.meta.dir,"build"))+'";',"","export class ExtCtxt extends Base {"];
  for(const name of ["path_ident","path_name","stmt_expr","stmt_local","stmt_item","block_expr","block","expr",
    "expr_path","expr_ident","expr_self","expr_name","expr_macro_call","expr_deref","expr_paren","expr_method_call",
    "expr_call","expr_call_ident","expr_call_global","expr_block","expr_array","expr_tuple","expr_bool"]){
    const fn=item(impl.body,"fn",name);
    source.push(fn.tokens.join(" "));
    out.push(...method(fn));
  }
  source.push("}");
  const ts=[...out,"}",""].join("\n");
  const report=checkSimilarity(path+".rs 片段",source.join("\n"),ts);
  return {target,report,ts};
}
if(import.meta.main){
  const {target,report,ts}=await buildFragment();
  console.log(report);
  await Bun.write(target,ts);
}
