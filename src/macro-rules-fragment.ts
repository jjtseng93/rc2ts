import {resolve} from "node:path";
import {item,parts,top} from "./fragment";
import {groupEnd,rustTokens} from "./rust";
import {macroUses} from "./mbe-fragment";
import {modulePath} from "./modules";
import {checkSimilarity} from "./similarity";

type Tokens=string[];
function check(ok:unknown,t:Tokens):asserts ok {
  if(!ok)throw SyntaxError("不支援的巨集編譯語法 "+t.slice(0,35).join(" "));
}
function expr(t:Tokens) {
  const raw=t.join("");
  check(/^[\w.,:()&!]+$/.test(raw),t);
  return raw.replaceAll("&mut","").replaceAll("&","").replaceAll("::",".")
    .replaceAll(",",", ").replaceAll(/exp!\((\w+)\)/g,"exp.$1")
    .replace("mbe.macro_parser.","macro_parser.");
}
function binding(t:Tokens) {
  const eq=top(t,"=");
  check(t[0]==="let" && eq<t.length,t);
  return "let "+t[eq-1]+" = "+expr(t.slice(eq+1))+";";
}
function block(b:Tokens,start:number) {
  const at=top(b,"{",start);
  return groupEnd(b,at);
}
function fields(body:Tokens) {
  return parts(body).map(p=>p.join("").replace(":",": ").replace("::",".").replace("Vec<MatcherLoc>","Locs<MatcherLoc>"));
}
function compile(t:Tokens,source:string[]) {
  const {head,body}=item(t,"fn","compile_declarative_macro");
  const open=top(head,"("),end=groupEnd(head,open);
  const args=parts(head.slice(open+1,end-1)).filter(a=>a[0]!=="attrs");
  const stmts=parts(body,";");
  const [macro,sep,tokens,parser]=stmts.slice(2,6),rules=stmts[9],loop=stmts[10],result=stmts[13];
  const cond=sep.join("").match(/^letexp_sep=ifmacro_rules\{exp!\((\w+)\)\}else\{exp!\((\w+)\)\}$/);
  check(cond && rules.join("")==="letmutrules=Vec::new()" && loop[0]==="while",sep);
  const start=top(loop,"{"),after=groupEnd(loop,start),b=loop.slice(start+1,after-1);
  const lhs=b.indexOf("lhs_tt")-1,lhsEnd=top(b,";",lhs),arrow=top(b,"if",lhsEnd);
  const rhs=top(b,"let",block(b,block(b,arrow))),rhsEnd=top(b,";",rhs);
  const check_rhs=top(b,";",rhsEnd+1),span=top(b,"let",check_rhs);
  const argsIf=top(b,"if",span),derive=block(b,argsIf)+1,func=block(b,derive)+1;
  const pushEnd=block(b,func),push=b.slice(func+1,pushEnd-1);
  const bodyFields=parts(result.slice(5,-1)).filter(p=>["name","span","node_id","rules","macro_rules"].includes(p[0]));
  check(loop.slice(0,start).join("")==="whilep.token!=token::Eof" &&
    b.slice(arrow,top(b,"{",arrow)).join("")==="ifletErr(e)=p.expect(exp!(FatArrow))" &&
    b.slice(rhsEnd+1,check_rhs).join("")==="check_emission(check_rhs(sess,&rhs))" &&
    b.slice(span,top(b,";",span)).join("")==="letlhs_span=lhs_tt.span()" &&
    push.join("")==="rules.push(MacroRule::Func{lhs,lhs_span,rhs});" &&
    b.slice(pushEnd).join("")==="ifp.token==token::Eof{break;}ifletErr(e)=p.expect(exp_sep){returndummy_syn_ext(e.emit_err());}" &&
    result.slice(0,5).join("")==="letexp=MacroRulesMacroExpander{" && bodyFields.length===5,b.slice(lhs));
  const noEof=b.slice(block(b,arrow),rhs);
  const missing=noEof.find(x=>x.startsWith('"'));
  check(missing && noEof.includes("check_no_eof"),noEof);
  const empty=block(loop,after);
  const message=loop[loop.indexOf("span_err",after)+4];
  check(message?.startsWith('"'),loop.slice(after));
  const selected=[...loop.slice(0,start+1),...b.slice(lhs,lhsEnd+1),...b.slice(arrow,block(b,block(b,arrow))),
    ...b.slice(rhs,check_rhs+1),...b.slice(span,argsIf),...push,...b.slice(pushEnd),...loop.slice(after-1,empty)];
  source.push(head.slice(0,open+1).join(" ")+args.map(a=>a.join(" ")).join(",")+head.slice(end-1).join(" ")+" {",
    ...[macro,sep,tokens,parser,rules].map(s=>s.join(" ")+";"),selected.join(" "),
    result.slice(0,5).join(" ")+bodyFields.map(p=>p.join(" ")).join(",")+" };",stmts[14].join(" ")," }");
  const params=args.map(p=>p.join("").replace(":&",":").replace("::",".").replace(":",": "));
  const compute=b.slice(top(b,";",top(b,";",span)+1)+1,argsIf-1);
  return ["export function compile_declarative_macro("+params.join(", ")+"): MacroRulesMacroExpander {",
    "    "+binding(macro),"    let exp_sep = macro_rules ? exp."+cond[1]+" : exp."+cond[2]+";",
    "    "+binding(tokens),"    "+binding(parser),"    let rules: Vec<MacroRule> = [];",
    "    while (p.token.kind !== token.Eof) {",
    "        "+binding(b.slice(lhs,lhsEnd)),
    "        if (!p.eat(exp.FatArrow)) return dummy_syn_ext();",
    "        let guar = check_no_eof(sess, p, "+missing+");","        if (guar) return dummy_syn_ext(guar);",
    "        "+binding(b.slice(rhs,rhsEnd)),
    "        check_emission(check_rhs(sess, rhs));",
    '        if (lhs_tt.tag !== "Delimited") return dummy_syn_ext();',
    "        let lhs_span = delim_span(lhs_tt.dspan);","        let delimited = lhs_tt.delimited;",
    "        "+binding(compute),
    '        rules.push({tag: "Func", lhs, lhs_span, rhs});',
    "        if (p.check(exp.Eof)) break;",
    "        if (!p.eat(exp_sep)) return dummy_syn_ext();","    }",
    "    if (!rules.length) {","        let guar = new SyntaxError("+message+");","        return dummy_syn_ext(guar);","    }",
    "    let expander: MacroRulesMacroExpander = { "+fields(bodyFields.flatMap(p=>[...p,","])).join(", ")+" };","    return expander;","}"];
}

export async function macroRulesFragment(input?:string) {
  const path="rustc_expand/src/mbe/macro_rules",file=resolve(import.meta.dir,"../compiler",path+".rs"),target=resolve(import.meta.dir,"../output",path+".partial.ts");
  const t=rustTokens(input??await Bun.file(file).text()),def=item(t,"enum","MacroRule"),expander=item(t,"struct","MacroRulesMacroExpander");
  const source=macroUses(t,["NodeId","Features","exp","Parser","Session","Edition","Ident","Span","MatcherLoc","RulePart","parse_one_tt"]);
  const func=parts(def.body).find(p=>p[0]==="Func");
  check(func && func[1]==="{",def.body);
  const members=parts(expander.body).filter(p=>["node_id","name","span","rules","macro_rules"].includes(p[0])).flatMap(p=>[...p,","]);
  source.push(def.head.join(" ")+" { "+func.join(" ")+" }",expander.head.join(" ")+" { "+members.join(" ")+" }");
  const out=['import { ast, NodeId, Features, exp, Parser, Session, Edition, Ident, Span, MatcherLoc, RulePart, parse_one_tt, mbe, token, Vec, Locs, span as delim_span, check_emission, dummy_syn_ext, rustc_parse, macro_parser } from "'+modulePath(target,resolve(import.meta.dir,"rules"))+'";',"",
    'export type MacroRule = { tag: "Func", '+fields(func.slice(2,-1)).join(", ")+' };',"",
    "export interface MacroRulesMacroExpander {",...fields(members).map(f=>"    "+f.replace(": bool",": boolean")+","),"}","",
    ...compile(t,source),""];
  const eof=item(t,"fn","check_no_eof"),rhs=item(t,"fn","check_rhs");
  const message=eof.body.find(x=>x.startsWith('"')),error=rhs.body.find(x=>x.startsWith('"'));
  check(message && error && eof.body.join("").startsWith("ifp.token==token::Eof{leterr_sp=p.token.span.shrink_to_hi();") &&
    rhs.body.join("").startsWith("match*rhs{mbe::TokenTree::Delimited(..)=>Ok(()),"),eof.body);
  source.push(eof.tokens.join(" "),rhs.tokens.join(" "));
  out.push("function check_no_eof(sess: Session, p: Parser, msg: string): SyntaxError | null {",
    "    if (p.check(exp.Eof)) {","        let err_sp = Span.shrink_to_hi(p.token.span);",
    '        let guar = new SyntaxError('+message+'+" at "+err_sp.hi+" ("+msg+")");',
    "        return guar;","    }","    return null;","}","",
    "function check_rhs(sess: Session, rhs: mbe.TokenTree) {",
    '    if (rhs.tag !== "Delimited") return new SyntaxError('+error+');',"    return null;","}","");
  const ts=out.join("\n");
  const report=checkSimilarity(path+".rs 片段",source.join("\n"),ts);
  return {target,ts,report};
}
if(import.meta.main) {
  const {target,ts,report}=await macroRulesFragment();
  console.log(report);
  await Bun.write(target,ts);
}
