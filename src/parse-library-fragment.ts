import {resolve} from "node:path";
import {item,parts,top} from "./fragment";
import {groupEnd,rustTokens} from "./rust";
import {checkSimilarity} from "./similarity";
import {modulePath} from "./modules";

type Tokens=string[];
function check(ok:unknown,t:Tokens):asserts ok {
  if(!ok)throw SyntaxError("不支援的解析器入口 "+t.slice(0,40).join(" "));
}

// SourceMap throws on I/O errors. Detailed rustc suggestions and external
// files without an in-memory source require a diagnostic context.
function successfulPath(name:string,b:Tokens) {
  if(name!=="new_parser_from_file" && name!=="source_file_to_stream")return b;
  const at=top(b,"unwrap_or_else");
  check(b[at-1]==="." && b[at+1]==="(" && b[at+2].startsWith("|"),b);
  const end=groupEnd(b,at+1);
  check(b[end]===";" && b.slice(at+2,end).includes(name==="new_parser_from_file"?"emit_fatal":"bug"),b);
  return [...b.slice(0,at-1),...b.slice(end)];
}

function expression(t:Tokens) {
  const raw=t.join("").replace(/\?$/,"");
  check(/^[\w.:(),]+$/.test(raw),t);
  return raw.replaceAll("::",".").replaceAll(",",", ").replaceAll(".as_ref()","")
    .replaceAll(".as_str()","").replace("sm.load_file(","await sm.load_file(");
}

function render(name:string,t:Tokens,source:string[]) {
  const {head:h,body}=item(t,"fn",name),open=top(h,"("),end=groupEnd(h,open);
  const b=successfulPath(name,body);
  source.push([...h,"{",...b,"}"].join(" "));
  const args=parts(h.slice(open+1,end-1)).map(a=>a.join("").replace(/&(?:'\w+?(?=ParseSess))?/,"")
    .replace(":String",":string").replace(":Path",":string").replace(":",": "));
  const ret=h.slice(end+1).join("").replace(/<'\w+>/g,"").replaceAll(",",", ");
  const async=body.includes("load_file");
  const out=[(h[0]==="pub"?"export ":"")+(async?"async ":"")+"function "+name+"("+args.join(", ")+"): "+
    (async?"Promise<"+ret+">":ret)+" {"];
  let i=0;
  while(b[i]==="let") {
    const start=b[i+1]==="mut"?i+2:i+1,semi=top(b,";",start);
    check(b[start+1]==="=" && semi<b.length,b.slice(start));
    out.push("    let "+b[start]+" = "+expression(b.slice(start+2,semi))+";");
    i=semi+1;
  }
  if(b[i]==="if") {
    const block=top(b,"{",i),after=groupEnd(b,block);
    const cond=b.slice(i+1,block).join("").match(/^(\w+).token==token::(\w+)$/);
    const span=b.slice(block+1,after-1).join("").match(/^(\w+).token.span=Span::new\((\w+),(\w+),\1.token.span.ctxt\(\),None\);$/);
    check(cond && span && cond[1]===span[1],b.slice(i));
    out.push("    if ("+cond[1]+".token.kind === token."+cond[2]+") {",
      "        "+span[1]+".token.span = Span.with_root_ctxt("+span[2]+", "+span[3]+");","    }");
    i=after;
  }
  out.push("    return "+expression(b.slice(i))+";","}");
  return out;
}

export async function parseLibraryFragment(input?:string) {
  const path="rustc_parse/src/lib",file=resolve(import.meta.dir,"../compiler",path+".rs"),target=resolve(import.meta.dir,"../output",path+".partial.ts");
  const t=rustTokens(input??await Bun.file(file).text());
  const start=top(t,"const");
  const label=t.slice(start-1,top(t,";",start)+1);
  check(label.slice(0,-3).join("")==="pubconstMACRO_ARGUMENTS:Option<&str>=Some(" && label.at(-2)===")",label);
  const source:string[]=[label.join(" ")];
  const compat=(name:string)=>modulePath(target,resolve(import.meta.dir,name));
  const out=[
    'import { Arc, FileName, Result } from "'+compat("source")+'";',
    'import { TokenKind as token } from "../../rustc_ast/src/token.partial";',
    'import { TokenStream } from "../../rustc_ast/src/tokenstream.partial";',
    'import { ParseSess, Span, Option, None, Ok } from "'+compat("parse-compat")+'";',
    'import { SourceFile } from "../../rustc_span/src/lib.partial";',
    'import { Parser } from "./parser/item.partial";',
    'import { StripTokens } from "./lexer/mod.partial";',
    'import { Lexer as lexer } from "./lexer/tokentrees.partial";',
    'type Diag = SyntaxError;', 'type Vec<T> = T[];',"",
    "export const MACRO_ARGUMENTS: Option<string> = "+label.at(-3)+";"];
  for(const name of ["new_parser_from_source_str","new_parser_from_file","new_parser_from_source_file","source_str_to_stream","source_file_to_stream"])
    out.push("",...render(name,t,source));
  const ts=out.join("\n")+"\n";
  const report=checkSimilarity(path+".rs 片段",source.join("\n"),ts);
  return {target,ts,report};
}
if(import.meta.main) {
  const {target,ts,report}=await parseLibraryFragment();
  console.log(report);
  await Bun.write(target,ts);
}
