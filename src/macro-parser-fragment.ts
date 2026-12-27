import {matcher} from "./matcher-fragment";
import {macroUses} from "./mbe-fragment";
import {resolve} from "node:path";
import {item,parts,top,matchArms} from "./fragment";
import {rustTokens,groupEnd} from "./rust";
import {modulePath} from "./modules";
import {checkSimilarity} from "./similarity";

type Tokens=string[];
function check(ok:unknown,t:Tokens):asserts ok {
  if(!ok)throw SyntaxError("不支援的巨集比對語法 "+t.slice(0,40).join(" "));
}

function locations(t:Tokens) {
  return ["export const MatcherLoc = {",...parts(t).map(p=>{
    const fields:string[]=[];
    if(p.length>1) {
      check(p[1]==="{" && groupEnd(p,1)===p.length,p);
      for(const f of parts(p.slice(2,-1))) {
        check(f.length===3 && f[1]===":",f);
        fields.push(f[0]+": "+f[2]);
      }
    }
    const data=fields.length?"{ "+fields.join(", ")+" }":"null";
    return "    "+p[0]+": loc."+p[0]+(fields.length?"<"+data+">":"")+",";
  }),"};","export type MatcherLoc = Variant<typeof MatcherLoc>;"];
}

function expression(t:Tokens):string {
  const raw=t.join("");
  if(raw==="MatcherLoc::Eof")return "MatcherLoc.Eof";
  if(t[0]==="MatcherLoc" && t[3]==="{" && groupEnd(t,3)===t.length) {
    const fields=parts(t.slice(4,-1)).map(p=>p.length===1?p[0]:p[0]+": "+expression(p.slice(2)));
    return "MatcherLoc."+t[2]+"({ "+fields.join(", ")+" })";
  }
  const call=top(t,"(");
  if(call<t.length && groupEnd(t,call)===t.length) {
    const name=t.slice(0,call).join("").replace("::",".");
    if(name.endsWith(".len"))return name+"()";
    const receiver=name.match(/^(.+)\.(as_(?:open|close)_token_kind)$/);
    if(receiver)return receiver[2]+"("+receiver[1]+")";
    check(["Token.new","inner","locs.push","count_metavar_decls"].includes(name),t);
    const args=parts(t.slice(call+1,-1)).map(p=>expression(p));
    return name+"("+args.join(", ")+")";
  }
  if(raw==="vec![]")return "new Locs()";
  check(/^(?:&(?:mut)?|\*)?[\w.\[\]]+(?:[+-]\d+)?$/.test(raw),t);
  return raw.replace(/^(?:&(?:mut)?|\*)/,"").replace(/([+-])/," $1 ");
}

function statements(t:Tokens):string[] {
  const lines:string[]=[];
  for(let i=0;i<t.length;) {
    if(t[i]==="if") {
      const at=top(t,"{",i),end=groupEnd(t,at);
      const test=t.slice(i,at).join("");
      if(test==="if!matches!(token,Token{kind:DocComment(..),..})")
        lines.push("if (!(token.kind instanceof Triple) || token.kind.tag !== TokenKind.DocComment) {");
      else {
        const pair=test.match(/^ifletSome\((\w+)\)=([\w.]+)$/);
        check(pair,t.slice(i,at));
        lines.push("let "+pair[1]+" = "+pair[2]+";","if ("+pair[1]+" !== null) {");
      }
      lines.push(...statements(t.slice(at+1,end-1)).map(l=>"    "+l));
      i=end;
      if(t[i]==="else") {
        const after=groupEnd(t,i+1);
        lines.push("} else {",...statements(t.slice(i+2,after-1)).map(l=>"    "+l));
        i=after;
      }
      lines.push("}");
      continue;
    }
    const semi=top(t,";",i),s=t.slice(i,semi),eq=top(s,"=");
    const decl=s[0]==="let";
    if(eq<s.length) {
      const add=s[eq-1]==="+";
      const lhs=expression(s.slice(decl?(s[1]==="mut"?2:1):0,add?eq-1:eq));
      const kind=lhs==="locs"?": Locs<MatcherLoc>":lhs==="dummy"?": MatcherLoc":"";
      if(lhs==="locs[idx_seq]")lines.push("locs.set(idx_seq, "+expression(s.slice(eq+1))+");");
      else lines.push((decl?"let ":"")+lhs+kind+(add?" += ":" = ")+expression(s.slice(eq+1))+";");
    } else lines.push((semi===t.length?"return ":"")+expression(s)+";");
    i=semi+1;
  }
  return lines;
}

function compute(body:Tokens) {
  const inner=item(body,"fn","inner");
  check(inner.body.slice(0,7).join("")==="forttintts{matchtt" && inner.body[7]==="{",inner.body);
  const out=["export function compute_locs(matcher: Vec<TokenTree>): Locs<MatcherLoc> {",
    "    function inner(tts: Vec<TokenTree>, locs: Locs<MatcherLoc>, next_metavar: usize, seq_depth: usize) {",
    "        for (let tt of tts) {","            switch (tt.tag) {"];
  for(const {pattern,value} of matchArms(inner.body.slice(8,-3))) {
    const p=pattern.join("").replace(/^&/,"");
    if(value.join("")==="unreachable!()") {
      out.push('                default: throw SyntaxError("invalid matcher");');
      continue;
    }
    const m=p.match(/^TokenTree::(\w+)\((.*)\)$/);
    const bindings:string[]=[];
    if(m) {
      const slots:Record<string,string[]>={Token:["token"],Delimited:["dspan","spacing","delimited"],Sequence:["dspan","seq"]};
      check(slots[m[1]]?.length===m[2].split(",").length,pattern);
      m[2].split(",").forEach((name,i)=>{
        if(name!=="_")bindings.push("let "+name+" = tt."+slots[m[1]][i]+";");
      });
    } else {
      check(p==="TokenTree::MetaVarDecl{span,name:bind,kind}",pattern);
      bindings.push("let {span, name: bind, kind} = tt.decl;");
    }
    const name=m?.[1]??"MetaVarDecl";
    if(name==="Delimited")bindings.push('if (!(span instanceof DelimSpan) || typeof delimited.delim !== "number") throw Error();');
    const code=statements(value.slice(1,-1)).map(l=>l.startsWith("inner(")?"next_metavar = "+l:l);
    out.push('                case "'+name+'": {',...[...bindings,...code].map(l=>"                    "+l),
      "                    break;","                }");
  }
  out.push("            }","        }","        return next_metavar;","    }",
    ...statements(body.slice(inner.tokens.length)).map(l=>"    "+l),"}");
  return out;
}

function count(t:Tokens) {
  const open=t.indexOf("{"),end=groupEnd(t,open);
  check(t.slice(0,open).join("")==="matcher.iter().map(|tt|matchtt" && t.slice(end).join("")===").sum()",t);
  const lines=["export function count_metavar_decls(matcher: Vec<TokenTree>): usize {","    let sum = 0;",
    "    for (let tt of matcher) {","        switch (tt.tag) {"];
  for(const {pattern,value} of matchArms(t.slice(open+1,end-1))) {
    if(value.join("")==="unreachable!()")lines.push('            default: throw SyntaxError("invalid matcher");');
    else {
      const tag=pattern[2];
      const rhs=expression(value).replace(/^seq\./,"tt.seq.").replace("(delim.","(tt.delimited.");
      lines.push('            case "'+tag+'": sum += '+rhs+"; break;");
    }
  }
  return [...lines,"        }","    }","    return sum;","}"];
}

export async function macroParserFragment(input?:string) {
  const path="rustc_expand/src/mbe/macro_parser",file=resolve(import.meta.dir,"../compiler",path+".rs"),target=resolve(import.meta.dir,"../output",path+".partial.ts");
  const t=rustTokens(input??await Bun.file(file).text()),def=item(t,"enum","MatcherLoc"),locs=item(t,"fn","compute_locs"),decls=item(t,"fn","count_metavar_decls");
  const source=[...macroUses(t,["Cow","ControlFlow","Rc","Parser","Tracker","DocComment","NonterminalKind","Token","TokenKind","Ident","Span","KleeneOp","TokenTree"]),...[def,locs,decls].map(m=>m.tokens.join(" "))];
  const out=['import { DelimSpan, Locs, loc, Variant, Token, TokenKind, Ident, Span, NonterminalKind, Vec, usize, Triple, as_open_token_kind, as_close_token_kind } from "'+modulePath(target,resolve(import.meta.dir,"mbe"))+'";',
    'import { KleeneOp, TokenTree } from "../mbe.partial";',"",...locations(def.body),"",...compute(locs.body),"",...count(decls.body),""];
  const methods=matcher(t,source,modulePath(target,resolve(import.meta.dir,"matcher")));
  out.unshift(methods[0]);
  out.push(...methods.slice(2));
  const ts=out.join("\n");
  const report=checkSimilarity(path+".rs 片段",source.join("\n"),ts);
  return {target,ts,report};
}
if(import.meta.main) {
  const {target,ts,report}=await macroParserFragment();
  console.log(report);
  await Bun.write(target,ts);
}
