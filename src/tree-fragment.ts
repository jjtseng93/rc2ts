import {resolve} from "node:path";
import {item,parts,top} from "./fragment";
import {groupEnd,rustTokens} from "./rust";
import {moduleIndex,modulePath} from "./modules";
import {checkSimilarity} from "./similarity";

type Tokens=string[];
function ensure(ok:unknown,t:Tokens):asserts ok {
  if(!ok) throw new SyntaxError("不支援的 token tree 語法 "+t.slice(0,24).join(" "));
}

function branch(t:Tokens) {
  ensure(t[0]==="if",t);
  const start=top(t,"{"), end=groupEnd(t,start);
  const rest=t.slice(end);
  ensure(!rest.length || rest[0]==="else",rest);
  const other=rest.slice(1);
  if(other[0]==="{") ensure(groupEnd(other,0)===other.length,other);
  return {cond:t.slice(1,start),yes:t.slice(start+1,end-1),no:other[0]==="{"?other.slice(1,-1):other};
}

// Keep the successful delimiter path. Source-map hints and recovery are not
// available until the diagnostic subsystem is translated.
function correctDelimiter(body:Tokens) {
  const stmts=parts(body,";");
  const at=stmts.findIndex(s=>s[1]==="close_spacing");
  ensure(at>0 && stmts[at-1][1]==="sm",body);
  const outer=branch(stmts[at].slice(3));
  const inner=branch(outer.yes);
  const pop=top(inner.yes,";");
  const bump=inner.yes.lastIndexOf("self");
  ensure(inner.yes.slice(bump).join("")==="self.bump_minimal()" && bump>pop,inner.yes);
  const keep=[...stmts[at].slice(0,4),...outer.cond,"{","if",...inner.cond,"{",
    ...inner.yes.slice(0,pop+1),...inner.yes.slice(bump),"}","}"];
  stmts.splice(at-1,2,keep);
  return stmts.flatMap((s,i)=>i===stmts.length-1?s:[...s,";"]);
}

function expr(t:Tokens):string {
  if(t[0]==="if") {
    const {cond,yes,no}=branch(t);
    return expr(cond)+" ? "+expr(yes)+" : "+expr(no);
  }
  if(t.includes("match")) {
    const m=t.indexOf("match"), start=top(t,"{",m);
    ensure(t.slice(start).join("")==="{Ok(val)=>val,Err(errs)=>returnErr(errs),})",t);
    return expr(t.slice(0,m).concat(t.slice(m+1,start),")"));
  }
  if(t[0]==="Ok" && t[2]==="(") {
    const p=parts(t.slice(3,-2));
    ensure(p.length===2 && p[0].join("")==="open_spacing",t);
    return "Ok({ open_spacing, tts: "+expr(p[1])+" })";
  }
  if(t[0]==="debug_assert") {
    const m=/^debug_assert!\(!matches!\((\w+),Delimiter::Invisible\(_\)\)\)$/.exec(t.join(""));
    ensure(m,t);
    return 'debug_assert(typeof '+m[1]+' === "number")';
  }
  ensure(t.length && !t.some(v=>["{","}",";","!","=>"].includes(v)),t);
  // Rust implements PartialEq<TokenKind> for Token.
  if(t[0]==="*" && t[2]==="==" && t[3]==="token")
    return t[1]+".kind === "+expr(t.slice(3));
  if(t.includes("=")) {
    const i=t.indexOf("=");
    return expr(t.slice(0,i))+" = "+expr(t.slice(i+1));
  }
  return t.join("").replaceAll("::",".").replaceAll("&","").replace(/\?$/,"")
    .replace(/\.unwrap\(\)$/,"").replace("=="," === ").replace("token.Eof","token.TokenKind.Eof")
    .replace(/([\w.]+)\.(open_delim|close_delim|is_punct)\(\)/,"token.$2($1)")
    .replace(/([\w.]+)\.glue\((\w+)\)/,"token.glue($1, $2)")
    .replace(/self\.(\w+_err)\(/,"Diag.$1(").replace("Vec.new()","Vec.new<TokenTree>()")
    .replace(/\.push\(\((.+)\)\)$/,".push([$1])").replace(/,(?! )/g,", ");
}

function indent(s:string) { return s.replace(/^./gm,c=>"    "+c); }
function block(head:string,body:string) {return head+" {\n"+indent(body)+"\n}";}

function optional(t:Tokens) {
  ensure(t.slice(0,3).join("")==="letSome(" && t.slice(4,6).join("")===")=",t);
  return {name:t[3],value:expr(t.slice(6))};
}

function conditional(t:Tokens,tail:boolean,bound?:string):string {
  const {cond,yes,no}=branch(t);
  let prefix="",test:string;
  if(cond[0]==="let") {
    const {name,value}=optional(cond);
    if(bound===name) test="("+name+" = "+value+") !== null";
    else {
      prefix="let "+name+" = "+value+";\n";
      test=name+" !== null";
    }
    bound=name;
  } else test=expr(cond);
  const first=prefix+block("if ("+test+")",statements(yes,tail));
  if(!no.length) return first;
  return first+" else "+(no[0]==="if"?conditional(no,tail,bound):block("",statements(no,tail)).trimStart());
}

function cursorRead(t:Tokens,alias?:string) {
  ensure(t.slice(0,2).join("")==="let(" && t[3]==="," && t.slice(5,7).join("")===")=",t);
  return "let { tok: "+(alias??t[2])+", space: "+t[4]+" } = "+expr(t.slice(7))+";";
}

// A Rust loop can break with a tuple. Bind its components outside the JS loop.
function loopPair(t:Tokens) {
  const left=t[2],right=t[4], body=t.slice(9,-1);
  ensure(t.slice(5,9).join("")===")=loop{" && t[3]===",",t);
  const first=top(body,";");
  const a=branch(body.slice(first+1)), b=branch(a.no);
  const opt=optional(b.cond);
  const alt=parts(b.no,";");
  ensure(alt.length===2 && alt[0][1]===left && body[2]===right,t);
  function exit(v:Tokens) {
    ensure(v[0]==="break" && v[1]==="(" && v.slice(-3).join("")===","+right+")",v);
    return left+" = "+expr(v.slice(2,-3))+";\nbreak;";
  }
  ensure(alt[1].join("")==="break("+left+","+right+")",alt[1]);
  const glued=block("if ("+opt.name+" !== null)",statements(b.yes,false)+"\ncontinue;");
  return "let "+left+": Spacing, "+right+": Token;\n"+block("for (;;)",
    cursorRead(body.slice(0,first),"next")+"\n"+right+" = next;\n"+
    block("if ("+expr(a.cond)+")",exit(a.yes.slice(0,-1)))+" "+
    block("else","let "+opt.name+" = "+opt.value+";\n"+glued+"\n"+left+" = "+expr(alt[0].slice(3))+";")+"\nbreak;");
}

function statement(t:Tokens,tail:boolean):string {
  if(t[0]==="loop") return block("for (;;)",statements(t.slice(2,-1),false));
  if(t[0]==="if") return conditional(t,tail);
  if(t[0]==="return") return "return "+expr(t.slice(1))+";";
  if(t[0]==="let") {
    const eq=top(t,"="),rhs=t.slice(eq+1);
    ensure(eq<t.length,t);
    if(rhs[0]==="loop") return loopPair(t);
    if(t[1]==="(" && rhs.includes("next_token_from_cursor")) return cursorRead(t);
    if(rhs[0]==="if" && rhs[1]==="let") {
      const outer=branch(rhs), inner=branch(outer.yes);
      const {name,value}=optional(outer.cond);
      const i=top(inner.yes,";");
      ensure(inner.cond.length===3 && inner.cond[1]==="==",inner.cond);
      // Delimiters are integer tags or object references. Object.is also
      // keeps this comparison statically resolved in the full THIR driver.
      const equal="Object.is("+inner.cond[0]+", "+inner.cond[2]+")";
      return "let "+t[1]+": Spacing;\nlet "+name+" = "+value+";\n"+
        block("if ("+name+" !== null && "+equal+")",
          expr(inner.yes.slice(0,i))+";\n"+t[1]+" = "+expr(inner.yes.slice(i+1))+";")+
        " else return Err(Diag.mismatch());";
    }
    if(rhs.slice(0,6).join("")==="std::mem::replace(") {
      const [place,value]=parts(rhs.slice(6,-1));
      ensure(place[0]==="&" && place[1]==="mut",rhs);
      const dest=expr(place.slice(2));
      return "let "+t[1]+" = "+dest+";\n"+dest+" = "+expr(value)+";";
    }
    const pattern=t[1]==="("?"{ "+expr(t.slice(2,eq-1))+" }":t[eq-1];
    return "let "+pattern+" = "+expr(rhs)+";";
  }
  if(tail && t[0]==="(") return "return { "+expr(t.slice(1,-1))+" };";
  return (tail?"return ":"")+expr(t)+";";
}

function statements(t:Tokens,tail:boolean) {
  const stmts=parts(t,";");
  return stmts.map((s,i)=>statement(s,tail && i===stmts.length-1)).join("\n");
}

export function treeMethod(head:Tokens,body:Tokens) {
  const end=groupEnd(head,2);
  const [receiver,...args]=parts(head.slice(3,end-1));
  ensure(["&self","&mutself"].includes(receiver.join("")) && head[end]==="->",head);
  const params=args.map(a=>a.join("").replace(":&",":").replace(":",": ").replace(": bool",": boolean"));
  let ret=head.slice(end+1).join("").replace(/^Result<(.+),Diag<'psess>>$/,"$1");
  if(ret==="(Spacing,TokenStream)") ret="{ open_spacing: Spacing, tts: TokenStream }";
  if(ret==="(Token,Spacing)") ret="{ this_tok: Token, this_spacing: Spacing }";
  return block(head[1]+"("+params.join(", ")+"): "+ret,(body.includes("self")?"let self = this;\n":"")+statements(body,true));
}

export async function treeFragment(input?:string) {
  const root=resolve(import.meta.dir,"../compiler"),output=resolve(import.meta.dir,"../output");
  const file=resolve(root,"rustc_parse/src/lexer/tokentrees.rs");
  const target=resolve(output,"rustc_parse/src/lexer/tokentrees.partial.ts");
  const index=moduleIndex(root,output);
  function path(...names:string[]) {
    const def=index.resolvePath(file,[names[0]]);
    ensure(def?.file && names.every(name=>index.resolvePath(file,[name])?.file===def.file),names);
    return modulePath(target,index.target(def.file).replace(/\.ts$/,".partial.ts"));
  }
  const tokens=rustTokens(input??await Bun.file(file).text());
  const impl=item(tokens,"impl","Lexer");
  const token=path("Token","Delimiter");
  const stream=path("TokenTree","TokenStream","Spacing","DelimSpacing","DelimSpan");
  const imports=[
    'import * as token from "'+token+'";',
    'import type { DelimiterValue as Delimiter, Token } from "'+token+'";',
    'import { DelimSpacing, DelimSpan, Spacing, TokenStream, TokenTree } from "'+stream+'";',
    'import { Lexer as Base } from "'+path("Lexer")+'";',
    'import { Vec, debug_assert, type Span, Ok, Err, Diag } from "'+modulePath(target,resolve(import.meta.dir,"stream"))+'";',
  ];
  const source=["use rustc_ast::token::{self,Delimiter,Token};",
    "use rustc_ast::tokenstream::{DelimSpacing,DelimSpan,Spacing,TokenStream,TokenTree};",
    "use rustc_errors::Diag;use super::Lexer;",impl.head.join(" ")+" {"];
  const methods=["token!: Token;\ndiag_info = { open_delimiters: [] as [Delimiter, Span][] };"];
  for(const name of ["lex_token_trees","lex_token_tree_open_delim","bump","bump_minimal","calculate_spacing"]) {
    const m=item(impl.body,"fn",name);
    const body=name==="lex_token_tree_open_delim"?correctDelimiter(m.body):m.body;
    const start=impl.body.findIndex((v,i)=>v==="fn" && impl.body[i+1]===name);
    const vis=impl.body.slice(start-4,start).join("")==="pub(super)"?"pub(super) ":"";
    source.push(vis+m.head.join(" ")+" { "+body.join(" ")+" }");
    methods.push(treeMethod(m.head,body));
  }
  source.push("}");
  const ts=imports.join("\n")+"\n\n"+block("export class Lexer extends Base",methods.join("\n\n"))+"\n";
  const report=checkSimilarity("rustc_parse/src/lexer/tokentrees.rs 片段",source.join("\n"),ts);
  return {target,report,ts:"// Partial translation by rc2ts. String input, no delimiter recovery.\n"+ts};
}

if(import.meta.main) {
  const {target,report,ts}=await treeFragment();
  console.log(report);
  await Bun.write(target,ts);
}
