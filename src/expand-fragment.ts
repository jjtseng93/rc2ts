import {resolve} from "node:path";
import {item,top,matchArms,parts} from "./fragment";
import {rustTokens,groupEnd} from "./rust";
import {macroUses} from "./mbe-fragment";
import {modulePath} from "./modules";
import {checkSimilarity} from "./similarity";

type Tokens=string[];
function check(ok:unknown,t:Tokens):asserts ok {
  if(!ok)throw SyntaxError("不支援的 AST 片段 "+t.slice(0,40).join(" "));
}

// Expand the type and discriminant repetitions in ast_fragments! for the
// parser branches supported by the translated parser.
function variants(t:Tokens,wanted:Set<string>){
  const def=top(t,"ast_fragments"),open=top(t,"{",def),body=t.slice(open+1,groupEnd(t,open)-1);
  const rhs=body.slice(top(body,"=>")+2,-1);
  const items=parts(item(rhs,"enum","AstFragment").body);
  const repeat=items.pop()!;
  check(repeat.join("")==="$($Kind($AstTy),)*",repeat);
  const call=top(t,"ast_fragments",open);
  check(t[call+1]==="!" && t[call+2]==="{",t.slice(call));
  const names=new Map<string,string>();
  const args=t.slice(call+3,groupEnd(t,call+2)-1);
  for(let i=0;i<args.length;){
    const end=groupEnd(args,i+1);
    if(wanted.has(args[i])){
      items.push(args.slice(i,end));
      names.set(args[i],args[end+1]);
    }
    i=groupEnd(args,end);
  }
  check(items.length===wanted.size && items.every(p=>wanted.has(p[0])),args);
  const method=item(item(rhs,"impl","AstFragmentKind").body,"fn","name");
  const fixed=parts(method.body.slice(3,-1));
  for(const arm of fixed.slice(0,2))names.set(arm[2],arm[4]);
  check(items.every(p=>names.get(p[0])?.startsWith('"')),method.body);
  return {items,names,method};
}

function convert(tokens:Tokens){
  return tokens.join("").replaceAll("::",".").replaceAll("this.","parser.").replaceAll("?","")
    .replaceAll("parser.token!=","parser.token.kind !== ").replaceAll("&&"," && ").replaceAll(",",", ");
}

function render(tag:string,v:Tokens){
  if(v[0]!=="{"){
    check(v.slice(0,4).join("")==="AstFragment::"+tag+"(" && v.includes("this"),v);
    return ["return "+convert(v)+";"];
  }
  if(tag==="OptExpr"){
    const first=top(v,"{",1),end=groupEnd(v,first);
    check(v[1]==="if" && v[end]==="else",v);
    return ["if ("+convert(v.slice(2,first))+") return "+convert(v.slice(first+1,end-1))+";",
      "return "+convert(v.slice(end+2,-2))+";"];
  }
  const start=top(v,"while",1),open=top(v,"{",start),end=groupEnd(v,open),name=v[3];
  check(v.slice(1,start).join("")==="letmut"+name+"=SmallVec::new();" && ["Items","Stmts"].includes(tag),v);
  const code=["let "+name+": SmallVec<ast."+tag.slice(0,-1)+"> = [];"];
  if(v[start+1]==="let"){
    const eq=top(v,"=",start);
    check(v.slice(start+1,eq).join("")==="letSome(item)",v);
    code.push("for (;;) {","    let item = "+convert(v.slice(eq+1,open))+";","    if (item === None) break;");
  }else code.push("while ("+convert(v.slice(start+1,open))+") {");
  return [...code,"    "+convert(v.slice(open+1,end-1)),"}","return "+convert(v.slice(end,-1))+";"];
}

export async function expandFragment(input?:string){
  const path="rustc_expand/src/expand",file=resolve(import.meta.dir,"../compiler",path+".rs"),target=resolve(import.meta.dir,"../output",path+".partial.ts");
  const t=rustTokens(input??await Bun.file(file).text());
  const source=macroUses(t,["token","PResult","Parser","AllowConstBlockItems","AttemptLocalParseRecovery","ForceCollect","SmallVec","Span"]);
  const fn=item(t,"fn","parse_ast_fragment"),body=fn.body;
  const selected=new Set(["Items","Stmts","Expr","OptExpr","MethodReceiverExpr","Ty","Crate"]);
  const {items:fields,names,method}=variants(t,selected);
  const arms=matchArms(body.slice(top(body,"{",2)+1,-2)).filter(a=>a.pattern.length===3 && selected.has(a.pattern[2]));
  check(arms.length===selected.size,body);
  source.push("pub enum AstFragment {"+fields.map(p=>p.join(" ")).join(",")+",}",
    "pub enum AstFragmentKind {"+fields.map(p=>p[0]).join(",")+",}",
    "impl AstFragmentKind { "+method.head.join(" ")+" { match self { "+fields.map(p=>"AstFragmentKind::"+p[0]+" => "+names.get(p[0])+",").join(" ")+" } } }",
    fn.head.join(" ")+" { Ok(match kind { "+arms.map(a=>a.tokens.join(" ")).join(" ")+" }) }");
  const out=['import { token, PResult, AllowConstBlockItems, AttemptLocalParseRecovery, ForceCollect, Parser, SmallVec, ast, Box, Option, Some, None, Variant, frag, list, Span } from "'+modulePath(target,resolve(import.meta.dir,"fragment-runtime"))+'";',"",
    "export const AstFragment = {",...fields.map(p=>{
      const ty=convert(p.slice(2,-1)).replace(/\[(.*);1\]/,"$1");
      return "    "+p[0]+": "+(p[0]==="Stmts"?"list":"frag")+"<"+ty+">()("+JSON.stringify(p[0])+"),";
    }),"};","export type AstFragment = Variant<typeof AstFragment>;","",
    "export enum AstFragmentKind {",...fields.map(p=>"    "+p[0]+","),"}","",
    "export function name(self: AstFragmentKind) {","    switch (self) {",
    ...fields.map(p=>"        case AstFragmentKind."+p[0]+": return "+names.get(p[0])+";"),"    }","}","",
    "export function parse_ast_fragment(this_: Parser, kind: AstFragmentKind): PResult<AstFragment> {","    switch (kind) {"];
  for(const {pattern,value} of arms){
    const lines=render(pattern[2],value).map(l=>l.replaceAll("parser.","this_."));
    const label="        case "+convert(pattern)+":";
    if(lines.length===1)out.push(label+" "+lines[0]);
    else out.push(label+" {",...lines.map(l=>"            "+l),"        }");
  }
  out.push("    }","}","");
  const complete=item(t,"fn","ensure_complete_parse"),cond=complete.body.slice(1,top(complete.body,"{"));
  check(cond.join("")==="parser.token!=token::Eof",cond);
  source.push(complete.head.join(" ")+" { if "+cond.join(" ")+" { } }");
  out.push("export function ensure_complete_parse(parser: Parser, macro_path: ast.Path, kind_name: string, span: Span) {",'    if ('+convert(cond)+') throw SyntaxError("incomplete "+kind_name);',"}","");
  const config=item(t,"struct","ExpansionConfig"),configImpl=item(t,"impl","ExpansionConfig");
  const cfgDefault=item(configImpl.body,"fn","default");
  const field=parts(config.body).find(p=>p[1]==="trace_mac");
  const flag=parts(cfgDefault.body.slice(2,-1)).find(p=>p[0]==="trace_mac");
  check(cfgDefault.head.join("")==="pubfndefault(crate_name:Symbol,features:&Features)->ExpansionConfig<'_>"&&
    field?.join("")==="pubtrace_mac:bool"&&cfgDefault.body.slice(0,2).join("")==="ExpansionConfig{"&&
    cfgDefault.body.at(-1)==="}"&&flag&&/^trace_mac:(true|false)$/.test(flag.join("")),cfgDefault.body);
  source.push(config.head.join(" ")+" { "+field.join(" ")+", }",configImpl.head.join(" ")+" { "+
    cfgDefault.head.slice(0,3).join(" ")+" ( ) "+cfgDefault.head.slice(groupEnd(cfgDefault.head,3)).join(" ")+" { ExpansionConfig { "+flag.join(" ")+", } } }");
  out.push("export interface ExpansionConfig {","    trace_mac: boolean,","}","","export const ExpansionConfig = {","    default(): ExpansionConfig {","        return { trace_mac: "+flag[2]+" }","    }","}","");
  const ts=out.join("\n");
  const report=checkSimilarity(path+".rs 片段",source.join("\n"),ts);
  return {target,report,ts};
}
if(import.meta.main){
  const {target,report,ts}=await expandFragment();
  console.log(report);
  await Bun.write(target,ts);
}
