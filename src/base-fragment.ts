import {resultFragment} from "./result-fragment";
import {resolve} from "node:path";
import {groups,item,parts,top} from "./fragment";
import {rustTokens,groupEnd} from "./rust";
import {macroUses} from "./mbe-fragment";
import {modulePath} from "./modules";
import {checkSimilarity} from "./similarity";

export async function baseFragment(input?:string){
  const path="rustc_expand/src/base",file=resolve(import.meta.dir,"../compiler",path+".rs"),target=resolve(import.meta.dir,"../output",path+".partial.ts");
  const t=rustTokens(input??await Bun.file(file).text());
  const source=macroUses(t,["PatKind","ThinVec","ErrorGuaranteed","TokenStream","NodeId","LocalExpnId","SmallVec","DiagCtxtHandle","MACRO_ARGUMENTS","Parser","Session","ParseSess","SourceMap","Span"]);
  const def=item(t,"struct","ExtCtxt"),impl=item(t,"impl","ExtCtxt");
  const out=['import { PatKind, ErrorGuaranteed, DUMMY_SP, expand, TokenStream, NodeId, DiagCtxtHandle, MACRO_ARGUMENTS, Parser, Session, ParseSess, LocalExpnId, SourceMap, Span, SmallVec, ast, Option, Box, Some, None, bool } from "'+modulePath(target,resolve(import.meta.dir,"expand-base"))+'";',""];
  const ty=(p:string[])=>p.join("").replaceAll("::",".").replace(";1]",", 1]").replace("Box<dynMacResult>","Box<MacResult>");
  const eager=item(t,"struct","MacEager"),methods=item(t,"impl","MacEager"),result=groups(t,"impl","MacResult").find(m=>m.head.at(-1)==="MacEager")!;
  const fallback=item(t,"fn","make_stmts_default"),trait=item(t,"trait","MacResult");
  if(fallback.body.join("")!=="expr.map(|e|{smallvec![ast::Stmt{id:ast::DUMMY_NODE_ID,span:e.span,kind:ast::StmtKind::Expr(e)}]})")throw SyntaxError("make_stmts_default");
  source.push(fallback.tokens.join(" "),trait.tokens.join(" "));
  out.push("function make_stmts_default(expr: Option<Box<ast.Expr>>): Option<SmallVec<[ast.Stmt, 1]>> {",
    "    return expr ? [new ast.Stmt(ast.DUMMY_NODE_ID, ast.StmtKind.Expr(expr), expr.span)] : None;",
    "}","","type Self = MacResult;","export class MacResult {");
  for(let i=0;i<trait.body.length;){
    const name=trait.body[i+1],fn=item(trait.body,"fn",name);
    i+=fn.tokens.length;
    const value=fn.body.join("");
    if(!["None","make_stmts_default(self.make_expr())","unreachable!()"].includes(value))throw SyntaxError(name);
    const line=value==="unreachable!()"?"throw Error()":"return "+value.replace("self.","this.");
    out.push("    "+name+"(this: Box<Self>): "+ty(fn.head.slice(top(fn.head,"->")+1))+" { "+line+" }");
  }
  out.push("}","");
  const fields=parts(eager.body);
  source.push(eager.tokens.join(" "),methods.head.join(" ")+" {");
  out.push("export class MacEager extends MacResult {",...fields.map(p=>"    public "+p[1]+": "+ty(p.slice(3))+" = None;"));
  for(const [,name] of fields){
    const fn=item(methods.body,"fn",name),open=top(fn.head,"("),end=groupEnd(fn.head,open);
    if(fn.body.join("")!=="Box::new(MacEager{"+name+":Some(v),..Default::default()})")throw SyntaxError(name);
    source.push(fn.tokens.join(" "));
    out.push("    static "+name+"(v: "+ty(fn.head.slice(open+3,end-1))+"): "+ty(fn.head.slice(end+1))+" {",
      "        let value = new MacEager();","        value."+name+" = Some(v);","        return Box.new(value);","    }");
  }
  source.push("}",result.head.join(" ")+" {");
  for(const [,name] of fields){
    const fn=item(result.body,"fn","make_"+name);
    if(fn.body.join("")!=="self."+name)throw SyntaxError(name);
    source.push(fn.tokens.join(" "));
    out.push("    make_"+name+"(): "+ty(fn.head.slice(top(fn.head,"->")+1))+" { return this."+name+"; }");
  }
  source.push("}");
  out.push("}","");
  resultFragment(t,source,out);
  const data=item(t,"struct","ExpansionData");
  const context=parts(data.body).filter(p=>["id","lint_node_id","is_trailing_mac"].includes(p[1]));
  const attrs=parts(def.body).filter(p=>["sess","ecfg","current_expansion"].includes(p[1]));
  source.push(data.head.join(" ")+" { "+context.map(p=>p.join(" ")).join(",")+", }",
    def.head.join(" ")+" { "+attrs.map(p=>p.join(" ")).join(",")+", }",impl.head.join(" ")+" {");
  if(attrs.map(p=>p.join("")).join(",")!=="pubsess:&'aSession,pubecfg:expand::ExpansionConfig<'a>,pubcurrent_expansion:ExpansionData")throw SyntaxError("ExtCtxt");
  out.push("export interface ExpansionData {",...context.map(p=>"    "+p[1]+": "+ty(p.slice(3))+","),"}","",
    "export class ExtCtxt {","    constructor("+[attrs[0],attrs[2],attrs[1]].map(p=>"readonly "+p[1]+": "+ty(p.slice(3)).replace("&'a","").replace("<'a>","")).join(", ")+" = expand.ExpansionConfig.default()) {}");
  for(const name of ["dcx","new_parser_from_tts","source_map","psess","with_def_site_ctxt"]){
    const {tokens,head,body}=item(impl.body,"fn",name);
    source.push(tokens.join(" "));
    const start=top(head,"("),end=groupEnd(head,start),args=parts(head.slice(start+1,end-1));
    if(args.shift()?.join("")!=="&self" || !body.every(v=>/^(\w+|::|[.,&()])$/.test(v)))throw SyntaxError(name);
    const result=head.slice(end+1).join("").replace(/^&'a/,"").replace(/<'a>$/,"");
    let value=body.join("").replaceAll("&","").replaceAll("::",".").replaceAll("self.","this.").replaceAll(",",", ");
    if(name==="with_def_site_ctxt"){
      if(value!=="span.with_def_site_ctxt(this.current_expansion.id.to_expn_id())")throw SyntaxError(name);
      value="Span.with_def_site_ctxt(span, this.current_expansion.id)";
    }
    out.push("    public "+name+"("+args.map(p=>p.join("").replace(":",": ")).join(", ")+"): "+result+" {","        return "+value+";","    }");
  }
  for(const name of ["trace_macros","set_trace_macros"]){
    const fn=item(impl.body,"fn",name);
    const getter=name==="trace_macros";
    if(fn.head.join("")!==(getter?"pubfntrace_macros(&self)->bool":"pubfnset_trace_macros(&mutself,x:bool)")||
      fn.body.join("")!==(getter?"self.ecfg.trace_mac":"self.ecfg.trace_mac=x"))throw SyntaxError(name);
    source.push(fn.tokens.join(" "));
    out.push("    public "+name+(getter?"(): bool { return ":"(x: bool) { ")+
      fn.body.join("").replace("self.","this.").replace("="," = ")+"; }");
  }
  source.push("}");
  const ts=[...out,"}",""].join("\n");
  const report=checkSimilarity(path+".rs 片段",source.join("\n"),ts);
  return {target,report,ts};
}
if(import.meta.main){
  const {target,report,ts}=await baseFragment();
  console.log(report);
  await Bun.write(target,ts);
}
