import {resolve} from "node:path";
import {item,parts,top,matchArms} from "./fragment";
import {groupEnd,rustTokens} from "./rust";
import {macroUses} from "./mbe-fragment";
import {unitEnum} from "./unit-enum";
import {modulePath} from "./modules";
import {checkSimilarity} from "./similarity";

type Tokens=string[];
function check(ok:unknown,t:Tokens):asserts ok {
  if(!ok)throw SyntaxError("不支援的巨集規則語法 "+t.slice(0,45).join(" "));
}

function expr(t:Tokens):string {
  const raw=t.join("");
  if(raw==="Vec::new()")return "[]";
  if(raw==="parser.token.kind.open_delim().is_none()")return "open_delim(parser.token.kind) === null";
  if(raw==="!parser.token.kind.is_close_delim_or_eof()")return "close_delim(parser.token.kind) === null && parser.token.kind !== token.Eof";
  if(raw==="ifpart.is_pattern(){count_metavar_decls(&sequence)}else{0}")return "part === RulePart.Pattern ? count_metavar_decls(sequence) : 0";
  if(raw==="DelimSpan{open:open_span,close:close_span}")return "new DelimSpan(open_span, close_span)";
  if(raw==="parser.token.ident().unwrap()")return "parser.token.ident()!";
  if(raw==="token::Ident(kw::DollarCrate,kind)")return "new TokenPair(token.Ident, kw.DollarCrate, kind)";
  if(raw==="debug_assert_eq!(parser.token.kind,token::CloseParen)")return "debug_assert(parser.token.kind === token.CloseParen)";
  if(raw==="debug_assert!(parser.token.kind.open_delim().is_some())")return "debug_assert(open_delim(parser.token.kind) !== null)";
  if(raw==="debug_assert_eq!(parser.token.kind.close_delim(),Some(delim))")return "debug_assert(close_delim(parser.token.kind) === delim)";
  if(raw==="(f)(parser)")return "f(parser)";
  if(raw==="|parser|parse(parser,part,sess,features,edition)")return "parseGroup(part, sess, features, edition)";
  if(raw==="(dspan,dspacing,delim,inner)")return "{dspan, dspacing, delim, inner}";
  const span=raw.match(/^([\w.]+)\.with_lo\((\w+)\.lo\(\)\)$/);
  if(span)return "Span.with_lo("+span[1]+", "+span[2]+".lo)";
  const record=top(t,"{");
  if(record<t.length) {
    const kind=t.slice(0,record).join("");
    check(["Delimited","SequenceRepetition","TokenTree::MetaVarDecl"].includes(kind) && groupEnd(t,record)===t.length,t);
    const fields=parts(t.slice(record+1,-1)).map(p=>p.join("").replace(":",": "));
    const object="{ "+fields.join(", ")+" }";
    return kind.startsWith("TokenTree")?"TokenTree.MetaVarDecl("+object+")":object;
  }
  const open=top(t,"(");
  if(open<t.length) {
    check(groupEnd(t,open)===t.length,t);
    const args=parts(t.slice(open+1,-1)).map(expr);
    const name=t.slice(0,open).join("").replaceAll("::",".");
    if(name==="exp!")return "exp."+args[0];
    if(name==="Some")return args[0];
    if(!name) {
      check(args.length===2 && args[1].startsWith("KleeneToken.new("),t);
      return "{separator: "+args[0]+", kleene: "+args[1]+"}";
    }
    return name+"("+args.join(", ")+")";
  }
  check(/^&?[\w.:]+$/.test(raw),t);
  return raw.replace(/^&/,"").replaceAll("::",".");
}

function emit(t:Tokens) {
  return parts(t,";").map(s=>{
    if(s[0]!=="let")return (s[0]==="return"?"return "+expr(s.slice(1)):expr(s))+";";
    const eq=top(s,"="),lhs=s.slice(s[1]==="mut"?2:1,eq).join("");
    const name=lhs==="(ident,kind)"?"{id: ident, kind}":lhs==="result"?"result: Vec<TokenTree>":
      lhs==="(dspan,dspacing,delim,tts)"?"{dspan, dspacing, delim, inner: tts}":
      lhs==="(separator,kleene)"?"{separator, kleene}":lhs;
    return "let "+name+" = "+expr(s.slice(eq+1))+";";
  });
}

function group(b:Tokens,start:number) {
  const open=top(b,"{",start);
  check(open<b.length,b.slice(start));
  return {open,end:groupEnd(b,open),body:b.slice(open+1,groupEnd(b,open)-1)};
}
const indent=(lines:string[])=>lines.map(l=>"    "+l);

function render(name:string,b:Tokens) {
  const all=(code:string[])=>({selected:b,code});
  if(name==="parse") {
    const start=top(b,"while"),g=group(b,start);
    return all([...emit(b.slice(0,start)),"while ("+expr(b.slice(start+1,g.open))+") {",
      ...indent(emit(g.body)),"}","return "+expr(b.slice(g.end))+";"]);
  }
  if(name==="parse_one_tt") {
    const g=group(b,0),semi=top(b,";",g.end);
    return all(["if ("+expr(b.slice(1,g.open))+") {",...indent(emit(g.body)),"}",
      ...emit(b.slice(g.end,semi)),"return "+expr(b.slice(semi+1))+";"]);
  }
  if(name==="parse_delimited") {
    const [assert,decl,...rest]=parts(b,";");
    check(decl.join("")==="lettokenstream::TokenTree::Delimited(dspan,dspacing,delim,_)=parser.clone_enclosing_delim()else{unreachable!()}",decl);
    const tail=rest.pop()!;
    return all([expr(assert)+";","let tree = parser.clone_enclosing_delim();","if (!(tree instanceof Quad)) return invalid();",
      "let {first: dspan, second: dspacing, third: delim} = tree;",
      'if (!(dspan instanceof DelimSpan) || typeof delim !== "number") return invalid();',...rest.flatMap(emit),"return "+expr(tail)+";"]);
  }
  if(name==="parse_tree") {
    const plain=group(b,0),leaf=group(plain.body,0),delim=group(plain.body,leaf.end);
    const wrap=top(b,"badly_parse_invis_delimited"),inner=b.slice(wrap+8,-2);
    check(b.slice(wrap,wrap+8).join("")==="badly_parse_invis_delimited(parser,|parser|{" && inner[0]==="if",b.slice(wrap));
    const repeat=group(inner,0),idAt=inner.indexOf("is_ident",repeat.end)-5,id=group(inner,idAt);
    check(inner.slice(idAt,id.open).join("")==="ifparser.token.is_ident()",inner.slice(idAt));
    const end=top(inner,"if",id.end);
    const tail=parts(repeat.body,";").pop()!;
    const selected=[...b.slice(0,wrap),...inner.slice(0,repeat.end),"else",...inner.slice(idAt,end-1)];
    return {selected,code:["if (!"+expr(b.slice(2,plain.open))+") {",
      "    if ("+expr(plain.body.slice(1,leaf.open))+") {",...indent(indent(emit(leaf.body))),
      "    } else {",...indent(indent(emit(delim.body))),"    }","}",
      ...emit(b.slice(plain.end+1,wrap)),
      "if ("+expr(inner.slice(1,repeat.open))+") {",
      ...indent(emit(repeat.body.slice(0,-tail.length))),"    return "+expr(tail)+";","}",
      "if ("+expr(inner.slice(idAt+1,id.open))+") return "+expr(id.body)+";","return invalid();"]};
  }
  if(name==="parse_dollar_ident") {
    const at=top(b,"if"),branch=group(b,at),arms=matchArms(group(b,branch.end).body);
    check(b.slice(at,branch.open).join("")==="ifletkw::Crate=ident.name&&letIdentKind::Normal|IdentKind::ForcedKeyword=kind",b.slice(at));
    return all([...emit(b.slice(0,at)),"if (ident.name === kw.Crate && (kind === IdentKind.Normal || kind === IdentKind.ForcedKeyword)) {",
      ...indent(emit(branch.body)),"}","switch (part) {",...arms.map(a=>"    case "+expr(a.pattern)+": return "+expr(a.value)+";"),"}"]);
  }
  if(name==="parse_metavar_decl") {
    const at=top(b,"if"),colon=group(b,at),binding=top(b,"let",colon.end+1);
    const recover=group(b,binding),next=recover.end+1,edition=top(b,"let",top(b,";",top(b,";",next)+1)+1);
    const kind=top(b,"let",top(b,";",edition)+1),unwrap=top(b,"unwrap_or_else",kind),end=top(b,";",unwrap);
    check(b.slice(binding,recover.open).join("")==="letSome((fragment,_))=parser.token.ident()else" &&
      b.slice(edition,edition+4).join("")==="letedition=||",b.slice(binding));
    const selected=[...b.slice(at,colon.open),"{","}",...b.slice(binding,recover.open-1),";",...b.slice(next,edition),...b.slice(kind,unwrap-1),...b.slice(end)];
    return {selected,code:["if (!"+expr(b.slice(at+2,colon.open))+") return invalid();",
      "let fragment = parser.token.ident()?.id;","if (!fragment) return invalid();",...emit(b.slice(next,edition)),
      ...emit(b.slice(kind,unwrap-1)),"return "+expr(b.slice(end+1))+";"]};
  }
  check(name==="parse_sep_and_kleene_op",b);
  const op=item(b,"fn","kleene_op"),arms=matchArms(group(op.body,0).body);
  const first=group(b,op.tokens.length),sep=group(b,first.end+1),optional=top(sep.body,"if"),err=group(sep.body,optional);
  const selected=[...b.slice(0,sep.open+1),...sep.body.slice(0,optional),...sep.body.slice(err.end),"}"];
  check(b.slice(first.end,sep.open).join("")==="elseif!parser.token.kind.is_delim()&&letSome(op)=parser.look_ahead(1,kleene_op)",b.slice(first.end));
  const code=["function kleene_op(t: Token): Option<KleeneOp> {","    switch (t.kind) {",
    ...arms.map(a=>"        "+(a.pattern[0]==="_"?"default":"case "+expr(a.pattern))+": return "+expr(a.value)+";"),
    "    }","}","let op = kleene_op(parser.token);","if (op !== None) {",
    ...indent(emit(first.body.slice(0,top(first.body,";",top(first.body,";")+1)+1))),
    "    return "+expr(parts(first.body,";").pop()!)+";","} else {",
    "    if (is_delim(parser.token.kind) || parser.token.kind === token.Eof) return invalid();",
    ...indent(emit(sep.body.slice(0,optional)).map(l=>l.replace("let token =","let separator =")).flatMap(l=>l==="let kleene = parser.token;"?[l,"op = kleene_op(kleene);","if (op === None || op === KleeneOp.ZeroOrOne) return invalid();"]:[l])),
    "    return "+expr(sep.body.slice(err.end)).replace("separator: token,","separator,")+";","}"];
  return {selected,code};
}

export async function quotedFragment(input?:string) {
  const path="rustc_expand/src/mbe/quoted",file=resolve(import.meta.dir,"../compiler",path+".rs"),target=resolve(import.meta.dir,"../output",path+".partial.ts");
  const t=rustTokens(input??await Bun.file(file).text()),part=item(t,"enum","RulePart");
  const source=macroUses(t,["Delimiter","IdentKind","NonterminalKind","Token","DelimSpacing","DelimSpan","Features","exp","Parser","Session","Edition","Ident","Span","kw","count_metavar_decls","Delimited","KleeneOp","KleeneToken","SequenceRepetition","TokenTree"]);
  source.push(part.tokens.join(" "));
  const out=['import { Delimiter, IdentKind, NonterminalKind, Token, token, DelimSpacing, DelimSpan, Features, exp, Parser, Session, Edition, Ident, Span, kw, Vec, Option, None, debug_assert, TokenPair, Quad, open_delim, close_delim, is_delim, invalid } from "'+modulePath(target,resolve(import.meta.dir,"quoted"))+'";',
    'import { count_metavar_decls } from "./macro_parser.partial";',
    'import { KleeneOp, KleeneToken, TokenTree } from "../mbe.partial";',"",
    unitEnum("RulePart",parts(part.body).map(p=>({name:p[0],docs:[]}))),""];
  for(const name of ["parse","parse_one_tt","parse_delimited","parse_tree","parse_dollar_ident","parse_metavar_decl","parse_sep_and_kleene_op"]) {
    const {head,body}=item(t,"fn",name),start=top(head,"("),end=groupEnd(head,start);
    const {selected,code}=render(name,body);
    source.push([...head,"{",...selected,"}"].join(" "));
    const args=parts(head.slice(start+1,end-1)).map(a=>a.join("").replaceAll("&mut","").replaceAll("&","").replaceAll("<'_>","")
      .replace("implFnOnce(Parser)->R","(parser: Parser) => R").replace(":",": "));
    const ret=head.slice(end+1).join("")
      .replace("(DelimSpan,DelimSpacing,Delimiter,R)","{dspan: DelimSpan, dspacing: DelimSpacing, delim: Delimiter, inner: R}")
      .replace("(Option<Token>,KleeneToken)","{separator: Option<Token>, kleene: KleeneToken}");
    if(name==="parse_delimited")out.push("function parseGroup(part: RulePart, sess: Session, features: Features, edition: Edition) {",
      "    return (parser: Parser) => parse(parser, part, sess, features, edition);","}","");
    out.push((name==="parse_one_tt"?"export ":"")+"function "+head.slice(1,start).join("")+"("+args.join(", ")+"): "+ret+" {",...indent(code),"}","");
  }
  const ts=out.join("\n");
  const report=checkSimilarity(path+".rs 片段",source.join("\n"),ts);
  return {target,ts,report};
}
if(import.meta.main) {
  const {target,ts,report}=await quotedFragment();
  console.log(report);
  await Bun.write(target,ts);
}
