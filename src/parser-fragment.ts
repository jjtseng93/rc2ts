import {resolve} from "node:path";
import {item,parts,top} from "./fragment";
import {moduleIndex,modulePath} from "./modules";
import {groupEnd,rustTokens} from "./rust";
import {unitEnum} from "./unit-enum";
import {checkSimilarity} from "./similarity";

type Tokens=string[];
function check(ok:unknown,t:Tokens):asserts ok {
  if(!ok) throw SyntaxError("不支援的 Parser 語法 "+t.slice(0,30).join(" "));
}

function type(t:Tokens) {
  return t.join("").replace(/&(?:'static|'a)?/g,"").replace(/^bool$/,"boolean")
    .replace(/^\((\w+),(\w+)\)$/,"Pair<$1, $2>");
}

function expr(t:Tokens):string {
  check(t.length,t);
  if(t[0]==="debug_assert") {
    const m=/^debug_assert!\(!matches!\((\w+)\.0.kind,token::(\w+)\(origin\)\|token::(\w+)\(origin\)iforigin.skip\(\)\)\)$/.exec(t.join(""));
    check(m,t);
    check(m[2]==="OpenInvisible" && m[3]==="CloseInvisible",t);
    return "let kind = "+m[1]+".first.kind;\nlet delim = open_delim(kind) ?? close_delim(kind);\n"+
      "debug_assert(delim === null || !skip(delim))";
  }
  if(t[0]==="matches") {
    check(t.slice(0,3).join("")==="matches!(" && t.at(-1)===")",t);
    return parts(t.slice(3,-1)).map(expr).join(" === ");
  }
  const eq=top(t,"==");
  if(eq<t.length && t.slice(0,eq).join("")==="self.token")
    return "token_eq(self.token.kind, "+expr(t.slice(eq+1))+")";
  check(t.every(v=>/^(?:\w+|::|[.*!(),])$/.test(v)),t);
  const value=t.join("").replace(/^\*/,"").replaceAll("::",".").replaceAll(",",", ").replaceAll(".0.",".first.");
  if(value==="None") return "null";
  if(value.endsWith(".is_dummy()")) return "Span.is_dummy("+value.slice(0,-11)+")";
  return value;
}

function statements(t:Tokens,tail:boolean,tuple=new Map<string,string>()):string[] {
  const lines:string[]=[];
  for(let i=0;i<t.length;) {
    if(t[i]==="if") {
      const start=top(t,"{",i),end=groupEnd(t,start);
      lines.push("if ("+expr(t.slice(i+1,start))+") {",
        ...statements(t.slice(start+1,end-1),false,tuple).map(l=>"    "+l),"}");
      i=end;
      continue;
    }
    const end=top(t,";",i),s=t.slice(i,end);
    i=end+1;
    const at=top(s,"=");
    if(at<s.length) {
      const letBinding=s[0]==="let",add=s[at-1]==="+";
      const lhs=expr(s.slice(letBinding?(s[1]==="mut"?2:1):0,at-(add?1:0)));
      const rhs=expr(s.slice(at+1));
      if(rhs.includes(".with_ctxt(")) {
        const dest=lhs.slice(0,-5);
        check(lhs.endsWith(".span") && rhs.endsWith(".with_ctxt("+lhs+".ctxt())"),s);
        // Rust took a token by value. Don't change a token in the shared tree.
        lines.push(dest.replace(".first","")+" = new Pair(Token.new("+dest+".kind, "+
          rhs.split(".")[0]+"), "+dest.replace(".first","")+".second);");
      } else if(tuple.get(rhs)==="Token") {
        lines.push(lhs+" = Token.new("+rhs+".kind, "+rhs+".span);");
      } else if(tuple.get(rhs)==="Spacing") {
        lines.push(lhs+" = Number("+rhs+");");
      } else lines.push((letBinding?"let ":"")+lhs+(add?" += ":" = ")+rhs+";");
      if(rhs.endsWith(".inlined_next_and_bump()"))
        lines.push('if (!('+lhs+'.first instanceof Token)) throw Error("token");');
    } else if(s[0]==="return") lines.push("return "+expr(s.slice(1))+";");
    else lines.push(...((tail && end===t.length?"return ":"")+expr(s)+";").split("\n"));
  }
  return lines;
}

function parameter(p:Tokens) {
  const colon=top(p,":");
  check(colon<p.length,p);
  let binding=p[0];
  if(binding==="(") {
    const names=parts(p.slice(1,colon-1));
    check(names.length===2 && names.every(a=>a.length===1),p);
    binding="{ first: "+names[0][0]+", second: "+names[1][0]+" }";
  } else check(colon===1,p);
  return binding+": "+type(p.slice(colon+1));
}

function render(m:ReturnType<typeof item>,source:string[],required:Map<string,string>) {
  const {head,body}=m;
  const fn=head.indexOf("fn"),name=head[fn+1],end=groupEnd(head,fn+2);
  const params=parts(head.slice(fn+3,end-1));
  const result=type(head.slice(end+1));
  const code:string[]=[];
  let projection=body;
  if(name==="new") {
    const start=top(body,"{"),close=groupEnd(body,start);
    check(body[start-1]==="Parser" && body[start-2]==="=",body);
    const values=new Map<string,string>(),fields:Tokens=[];
    for(const f of parts(body.slice(start+1,close-1))) {
      if(f[0]==="capture_state") continue;
      fields.push(...f,",");
      if(f[0]==="..") continue;
      check(required.has(f[0]),f);
      values.set(f[0],expr(f.length===1?f:f.slice(2)));
    }
    check(values.size===required.size,body);
    projection=[...body.slice(0,start+1),...fields.slice(0,-1),...body.slice(close-1)];
    code.push("let "+body[start-3]+" = new Parser("+[...required.keys()].map(k=>values.get(k)).join(", ")+");",
      ...statements(body.slice(close+1),true));
  } else {
    check(["&self","&mutself"].includes(params.shift()!.join("")),head);
    code.push("let self = this;");
    const tuple=new Map<string,string>();
    for(const param of params) {
      if(param[0]!=="(") continue;
      const colon=top(param,":");
      const names=parts(param.slice(1,colon-1)),types=parts(param.slice(colon+2,-1));
      check(names.length===types.length,param);
      for(const [i,binding] of names.entries()) {
        tuple.set(binding[0],type(types[i]));
        if(type(types[i])==="Token") code.push('if (!('+binding[0]+' instanceof Token)) throw Error("token");');
      }
    }
    code.push(...statements(body,!!result,tuple));
  }
  source.push(head.join(" ")+" { "+projection.join(" ")+" }");
  const signature=(head[0]==="pub"?"public ":"")+(name==="new"?"static ":"")+name+
    "("+params.map(parameter).join(", ")+")"+(result && result!=="Self"?": "+result:"");
  return ["    "+signature+" {",...code.map(l=>"        "+l),"    }"].join("\n");
}

export async function parserFragment(input?:string) {
  const root=resolve(import.meta.dir,"../compiler"),output=resolve(import.meta.dir,"../output");
  const file=resolve(root,"rustc_parse/src/parser/mod.rs"),target=resolve(output,"rustc_parse/src/parser/mod.partial.ts");
  const index=moduleIndex(root,output);
  function path(...names:string[]) {
    const def=index.resolvePath(file,[names[0]]);
    check(def?.file && names.every(n=>index.resolvePath(file,[n])?.file===def.file),names);
    return modulePath(target,index.target(def.file).replace(/\.ts$/,".partial.ts"));
  }
  const t=rustTokens(input??await Bun.file(file).text());
  const source=["use rustc_ast::token::{self,Token,TokenKind};use rustc_ast::tokenstream::{Spacing,TokenCursor,TokenStream};",
    "use rustc_session::parse::ParseSess;use rustc_span::{ErrorGuaranteed,Span,Symbol};use token_type::TokenTypeSet;pub use token_type::{ExpKeywordPair,ExpTokenPair,TokenType};"];
  const out=[
    'import { Token, open_delim, close_delim, skip, TokenKindValue as TokenKind } from "'+path("Token","TokenKind")+'";',
    'import { Spacing, TokenCursor, TokenStream } from "'+path("TokenCursor","TokenStream","Spacing")+'";',
    'import { TokenTypeSet, ExpKeywordPair, ExpTokenPair, TokenType } from "'+path("TokenTypeSet","ExpKeywordPair","ExpTokenPair","TokenType")+'";',
    'import { Span, Symbol, ErrorGuaranteed, u16, u32, str, ParseSess, token_eq } from "'+modulePath(target,resolve(import.meta.dir,"parse-compat"))+'";',
    'import { Pair, Option, debug_assert } from "'+modulePath(target,resolve(import.meta.dir,"stream"))+'";',"",
  ];
  const recovery=item(t,"enum","Recovery");
  source.push(recovery.tokens.join(" "));
  out.push(unitEnum("Recovery",parts(recovery.body).map(p=>({name:p[0],docs:[]}))),"");
  const def=item(t,"struct","Parser"),impl=item(t,"impl","Parser");
  const fields=new Set(["psess","token","token_spacing","prev_token","capture_cfg","expected_token_types",
    "token_cursor","num_bump_calls","break_last_token","subparser_name","recovery","in_fn_body",
    "unmatched_angle_bracket_count","angle_bracket_nesting","parsing_generics","last_unexpected_token_span",
    "current_closure","fn_body_missing_semi_guar"]);
  const required=new Map<string,string>();
  const closure=item(t,"struct","ClosureSpans");
  source.push(closure.tokens.join(" "),def.head.join(" ")+" {");
  out.push("interface ClosureSpans {",...parts(closure.body).map(p=>"    "+parameter(p)+","),"}","","export class Parser {");
  for(const f of parts(def.body)) {
    const name=f[f.indexOf(":")-1];
    if(!fields.delete(name)) continue;
    source.push(f.join(" ")+",");
    const eq=top(f,"="),ty=type(f.slice(f.indexOf(":")+1,eq));
    if(eq===f.length) required.set(name,ty);
    else out.push("    "+(f[0]==="pub"?"public ":"")+name+": "+ty+" = "+expr(f.slice(eq+1))+";");
  }
  check(fields.size===0,[...fields]);
  out.push("    constructor("+Array.from(required,([field,ty])=>"public "+field+": "+ty).join(", ")+") {}");
  source.push("}",impl.head.join(" ")+" {");
  for(const name of ["new","may_recover","check","check_noexpect","eat_noexpect","eat","check_keyword",
    "eat_keyword","eat_keyword_noexpect","eat_forced_keyword_noexpect","check_or_expected","check_ident",
    "bump_with","inlined_bump_with","bump"]) {
    const start=impl.body.findIndex((v,i)=>v==="fn" && impl.body[i+1]===name);
    if(impl.body.slice(start-4,start).join("")==="pub(crate)") source.push("pub(crate)");
    out.push("",render(item(impl.body,"fn",name),source,required));
  }
  source.push("}");
  const ts=[...out,"}",""].join("\n");
  const report=checkSimilarity("rustc_parse/src/parser/mod.rs 片段",source.join("\n"),ts);
  return {target,report,ts};
}

if(import.meta.main) {
  const {target,ts,report}=await parserFragment();
  console.log(report);
  await Bun.write(target,ts);
}
