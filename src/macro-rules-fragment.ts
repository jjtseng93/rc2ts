import {resolve} from "node:path";
import {item,parts,top,matchArms} from "./fragment";
import {groupEnd,rustTokens} from "./rust";
import {macroUses} from "./mbe-fragment";
import {modulePath} from "./modules";
import {checkSimilarity} from "./similarity";

type Tokens=string[];
function expandType(t:Tokens){
  return t.join("").replace(/&'\w+mutExtCtxt<'\w+>/,"ExtCtxt").replace(/Parser<'\w+>/,"Parser")
    .replace(/&'\w+\[MatcherLoc\]/,"Locs<MatcherLoc>").replace(/&'\w+\[MacroRule\]/,"Vec<MacroRule>")
    .replace("bool","boolean").replace(":",": ");
}

function expansion(t:Tokens,source:string[]){
  const def=item(t,"struct","ParserAnyMacro"),impl=item(t,"impl","ParserAnyMacro");
  const from=item(impl.body,"fn","from_tts"),init=parts(from.body.slice(2,-1));
  const args=(head:Tokens)=>{
    const start=top(head,"(");
    return parts(head.slice(start+1,groupEnd(head,start)-1));
  };
  check(from.body.slice(0,2).join("")==="Self{" && init.length===parts(def.body).length,from.body);
  const make=item(impl.body,"fn","make"),bmake=make.body;
  const atMake=top(bmake,"match"),openMake=top(bmake,"{",atMake);
  const guard=top(bmake,"if"),brace=top(bmake,"{",guard),last=groupEnd(bmake,brace);
  const advance=bmake.slice(last-7,last-1),condition=bmake.slice(guard+1,brace);
  const callMake=bmake.slice(atMake+1,openMake);
  check(callMake.join("")==="parse_ast_fragment(parser,kind)" && advance.join("")==="parser.bump();" &&
    condition.join("")==="kind==AstFragmentKind::Expr&&parser.token==token::Semi" &&
    bmake.slice(last).join("")==="letpath=ast::Path::from_ident(macro_ident.with_span_pos(site_span));ensure_complete_parse(parser,&path,kind.name(),site_span);fragment",bmake);
  const projected=[...bmake.slice(0,top(bmake,";")+1),...bmake.slice(atMake-3,atMake),...callMake,";",
    ...bmake.slice(guard,brace+1),...advance,"}",...bmake.slice(last)];
  source.push(def.tokens.join(" "),impl.head.join(" ")+" { "+make.head.join(" ")+" { "+projected.join(" ")+" } "+from.tokens.join(" ")+" }");
  const out=["export interface ParserAnyMacro {","    make(kind: AstFragmentKind): AstFragment;",...parts(def.body).map(f=>"    "+expandType(f)+","),"}","",
    "function make(this: ParserAnyMacro, kind: AstFragmentKind): AstFragment {",
    "    let { site_span, macro_ident, parser } = this;",
    "    let fragment = "+callMake.join("")+";",
    "    if ("+condition.join("").replace("::",".").replaceAll("=="," === ").replace("&&parser.token"," && parser.token.kind").replace("::",".")+") {",
    "        "+advance.join(""),"    }",
    "    let path = ast.Path.from_ident(macro_ident.with_span_pos(site_span));",
    "    ensure_complete_parse(parser, path, name(kind), site_span);",
    "    return fragment;","}","",
    "export const ParserAnyMacro = {","    from_tts("+args(from.head).map(expandType).join(", ")+"): ParserAnyMacro {",
    "        return {","            make,",...init.map(row=>"            "+(row.length===1?row[0]:row[0]+": "+expr(row.slice(2)))+","),
    "        };","    }","};",""];
  const implTT=item(t,"impl","TTMacroExpander"),method=item(implTT.body,"fn","expand");
  check(implTT.head.at(-1)==="MacroRulesMacroExpander" && method.body.slice(0,6).join("")==="ExpandResult::Ready(expand_macro(",method.body);
  const actual=parts(method.body.slice(6,-2)).filter(p=>!p.includes("on_unmatched_args"));
  source.push(implTT.head.join(" ")+" { "+method.head.join(" ")+" { "+method.body.slice(0,6).join(" ")+actual.map(p=>p.join(" ")).join(",")+")) } }");
  out.push("export function expand(self: MacroRulesMacroExpander, "+args(method.head).slice(1).map(expandType).join(", ")+") {",
    "    return expand_macro("+actual.map(expr).join(", ")+");","}","");
  const f=item(t,"fn","expand_macro"),b=f.body,params=args(f.head).filter(p=>p[0]!=="on_unmatched_args");
  const start=top(f.head,"("),end=groupEnd(f.head,start);
  const first=top(b,";"),attempt=top(b,"let",first),at=top(b,"match",attempt);
  const arm=matchArms(b.slice(top(b,"{",at)+1,-1))[0],body=arm.value.slice(1,-1);
  const stmts=parts(body,";"),local=top(body,"let",top(body,"if"));
  const trans=stmts[5],call=trans.slice(4,top(trans,"{"));
  const final=top(body,"Box",local);
  check(arm.pattern.join("")==="Ok((rule_index,named_matches))" && stmts[0].join("")==="letrule=&rules[rule_index]" &&
    stmts[1].join("").startsWith("letMacroRule::Func{lhs,rhs,..}=ruleelse") &&
    stmts[2].join("").startsWith("letmbe::TokenTree::Delimited(rhs_span,_,rhs)=rhselse") &&
    call[0]==="transcribe" && body.slice(final,final+5).join("")==="Box::new(ParserAnyMacro",body);
  const invalid=stmts[1].find(s=>s.startsWith('"'));
  const error=stmts[2].find(s=>s.startsWith('"'));
  check(invalid && error && body.slice(local,final).join("").includes("cx.resolver.record_macro_rule_usage(node_id,rule_index)"),body);
  const selected=[...b.slice(0,first+1),...b.slice(attempt,top(b,"{",at)+1),...arm.pattern,"=>","{",...body.slice(0,top(body,"let",body.indexOf("id")+1)),
    ...trans.slice(0,3),...call,";",...body.slice(local),"}","}"];
  source.push([...f.head.slice(0,start+1),...params.flatMap(p=>[...p,","]),...f.head.slice(end-1),"{",...selected,"}"].join(" "));
  const isLocal=item(t,"fn","is_defined_in_current_crate");
  check(isLocal.body.join("")==="node_id!=DUMMY_NODE_ID",isLocal.body);
  source.push(isLocal.tokens.join(" "));
  out.push("function expand_macro("+params.map(expandType).join(", ")+"): ParserAnyMacro {",
    "    "+binding(b.slice(0,first)),
    "    "+binding(b.slice(attempt,at-1)).replace("NoopTracker","new NoopTracker()"),
    '    if (typeof try_success_result === "number") throw SyntaxError("no matching rule for "+name.name);',
    "    let { i: rule_index, named_matches } = try_success_result;",
    "    let rule = rules.at(rule_index);",
    '    if (!(rule instanceof MacroRule) || rule.tag !== "Func") throw Error('+invalid+');',
    "    let { lhs, rhs: tree } = rule;",
    '    if (tree.tag !== "Delimited") throw Error('+error+');',
    "    let { dspan: rhs_span, delimited: rhs } = tree;",
    "    "+binding(stmts[3]).replace("rhs_span.entire()","delim_span(rhs_span)"),
    "    "+binding(stmts[4]),
    "    let { transcribe } = cx;",
    "    let tts = "+expr(call.filter(x=>x!=="*"))+";",
    "    "+binding(body.slice(local,top(body,";",local))),
    "    if (is_local) {","        cx.resolver.record_macro_rule_usage(node_id, rule_index);","    }",
    "    return "+expr(body.slice(final+4,-1))+";","}","",
    "function is_defined_in_current_crate(node_id: NodeId): boolean {",
    "    return node_id !== DUMMY_NODE_ID;","}","");
  return out;
}
function tracker(t:Tokens,source:string[]){
  const which=item(t,"enum","WhichMatcher"),aliases=item(t,"impl","WhichMatcher");
  const def=item(t,"trait","Tracker"),impl=item(t,"impl","Tracker");
  check(impl.head.slice(-2).join("")==="forNoopTracker",impl.head);
  source.push(which.tokens.join(" "),aliases.tokens.join(" "),def.tokens.join(" "),impl.tokens.join(" "));
  const variants=parts(which.body).map(v=>v.join(""));
  const out=["export enum WhichMatcher {",...variants.map(v=>"    "+v+",")];
  for(const row of parts(aliases.body,";")){
    const m=row.join("").match(/^pub\(crate\)const(\w+):Self=Self::(\w+)$/);
    check(m && variants.includes(m[2]),row);
    out.push("    "+m[1]+" = "+m[2]+",");
  }
  out.push("}","","export interface Tracker {");
  const methods:string[]=[];
  for(const h of parts(def.body,";")){
    const f=item(impl.body,"fn",h[1]);
    function signature(head:Tokens) {
      const end=groupEnd(head,2);
      const params=parts(head.slice(3,end-1)).filter(a=>a.at(-1)!=="self");
      const args=params.map(a=>a.join("").replace("&'matcher[MatcherLoc]","Locs<MatcherLoc>").replace("&'matcher","")
        .replace("&Parser<'_>","Cow<Parser>").replace("&","").replace(":",": "));
      return head[1]+"("+args.join(", ")+"): "+(head.slice(end+1).join("").replace("&'staticstr","string")||"void");
    }
    out.push("    "+signature(h)+";");
    const val=f.body.join("");
    check(!val || /^"[^"]*"$|^Recovery::\w+$/.test(val),f.body);
    methods.push("    "+signature(f.head).replace(": void","")+" {"+(val?" return "+val.replace("::",".")+"; ":"")+"}");
  }
  return [...out,"}","","export class NoopTracker implements Tracker {",...methods,"}",""];
}
function matching(t:Tokens,source:string[]) {
  const f=item(t,"fn","try_match_macro"),b=f.body;
  const init=parts(b,";"),start=top(b,"for"),open=top(b,"{",start);
  const trace=top(b,"let",open+2),prep=top(b,";",trace)+1,match=top(b,"match",prep);
  const arms=top(b,"{",match),cases=matchArms(b.slice(arms+1,groupEnd(b,arms)-1));
  const end=b.slice(top(b,";",groupEnd(b,open))+1);
  const apply=b.slice(prep,match);
  check(init[0].join("")==="letparser=parser_from_cx(psess,arg.clone(),T::recovery())" && init[1].join("")==="letmuttt_parser=TtParser::new()" &&
    apply.join("")==="track.prepare(WhichMatcher::FOR_FUNC,lhs);letresult=tt_parser.parse_tt(&mutCow::Borrowed(&parser),lhs,track);track.after_arm(&result);" &&
    cases.map(c=>c.pattern[0]).join()==="Success,Failure,Ambiguity,ErrorReported" && end.join("")==="Err(CanRetry::Yes)",b);
  const selected=cases.slice(0,3).flatMap(c=>{
    const i=c.value.indexOf("return");
    return [...c.pattern,"=>","{",...(i<0?[]:c.value.slice(i,-1)),"}"];
  });
  check(selected.join("")==="Success(named_matches)=>{returnOk((i,named_matches));}Failure=>{}Ambiguity=>{returnErr(CanRetry::Yes);}",selected);
  source.push([...f.head,"{",...init[0],";",...init[1],";",...b.slice(start,trace),...b.slice(prep,arms+1),...selected,"}","}",...end,"}"].join(" "));
  return [`export function try_match_macro<T extends Tracker>(psess: ParseSess, arg: TokenStream, rules: Vec<MacroRule>, track: T): Result<MatchResult, CanRetry> {
    let parser = parser_from_cx(psess, arg.clone(), track.recovery());
    let tt_parser = TtParser.new();
    let i = 0;
    for (let rule of rules) {
        let { lhs } = rule;
        track.prepare(WhichMatcher.FOR_FUNC, lhs);
        let result = tt_parser.parse_tt(Cow.Borrowed(parser), lhs, track);
        track.after_arm(result);
        switch (result.tag) {
            case "Success": {
                let named_matches = result.matches;
                return Ok(i, named_matches);
            }
            case "Failure": break;
            case "Ambiguity": return Err(CanRetry.Yes);
        }
        i++;
    }
    return Err(CanRetry.Yes);
}`,""];
}
function repetitions(t:Tokens,source:string[]) {
  const empty=item(t,"fn","is_empty_token_tree"),checkSeq=item(t,"fn","check_lhs_no_empty_seq");
  const start=top(empty.body,"{"),end=groupEnd(empty.body,start),rest=empty.body.slice(end+2,-1);
  const loop=top(rest,"while"),inner=top(rest,"{",loop),arms=top(rest,"{",inner+1);
  const cases=rest.slice(arms+1,groupEnd(rest,arms)-1);
  const seq=cases.findIndex((x,i)=>x==="Sequence" && cases[i-1]==="::");
  const keep=cases.slice(seq-4);
  const ops=keep.join("").match(/if\(sub_seq.kleene.op==mbe::KleeneOp::(\w+)\|\|sub_seq.kleene.op==mbe::KleeneOp::(\w+)\)/);
  check(ops && empty.body.slice(0,end).join("")==="ifseq.separator.is_some(){false}" && keep.join("").endsWith("_=>is_empty=false,"),keep);
  const b=checkSeq.body,err=b.find(x=>x.startsWith('"'));
  check(err && b.join("").includes("ifis_empty_token_tree(sess,seq)") && b.join("").includes("check_lhs_no_empty_seq(sess,&seq.tts)?"),b);
  const doc=cases.indexOf("DocComment"),a=cases.lastIndexOf("mbe",doc),z=top(cases,"=>",a);
  const del=b.indexOf("Delimited")-2,vis=b.indexOf("check_redundant_vis_repetition");
  check(doc>0 && del>0 && vis>0,b);
  check(cases.slice(a,z).join("")==="mbe::TokenTree::Token(t@Token{kind:DocComment(..),..})",cases.slice(a,z));
  source.push([...empty.head,"{",...empty.body.slice(0,end+2),...rest.slice(0,arms+1),...cases.slice(a,z+1),"{","}",...keep,...rest.slice(groupEnd(rest,arms)-1),"}","}"].join(" "),[...checkSeq.head,"{",...b.slice(0,top(b,"{",top(b,"{")+1)+1),...b.slice(del,vis),...b.slice(top(b,";",vis)+1),"}"].join(" "));
  return [`function is_empty_token_tree(sess: Session, seq: mbe.SequenceRepetition): boolean {
    if (seq.separator !== null) return false;
    let is_empty = true;
    for (let tt of seq.tts) {
        if (tt.tag === "Token" && tt.token.kind instanceof Triple && tt.token.kind.tag === token.DocComment) continue;
        if (tt.tag === "Sequence") {
            let sub_seq = tt.seq;
            if (sub_seq.kleene.op === mbe.KleeneOp.${ops[1]} || sub_seq.kleene.op === mbe.KleeneOp.${ops[2]}) continue;
        }
        is_empty = false;
    }
    return is_empty;
}

function check_lhs_no_empty_seq(sess: Session, tts: Vec<mbe.TokenTree>) {
    for (let tt of tts) {
        if (tt.tag === "Delimited") {
            let del = tt.delimited;
            check_lhs_no_empty_seq(sess, del.tts);
        }
        if (tt.tag === "Sequence") {
            let seq = tt.seq;
            if (is_empty_token_tree(sess, seq)) {
                let sp = delim_span(tt.dspan);
                let err = sess.dcx().struct_span_err(sp, ${err});
                throw err.emit_err();
            }
            check_lhs_no_empty_seq(sess, seq.tts);
        }
    }
}`,""];
}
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
  const bodyFields=parts(result.slice(5,-1)).filter(p=>["name","span","node_id","transparency","rules","macro_rules"].includes(p[0]));
  check(loop.slice(0,start).join("")==="whilep.token!=token::Eof" &&
    b.slice(arrow,top(b,"{",arrow)).join("")==="ifletErr(e)=p.expect(exp!(FatArrow))" &&
    b.slice(rhsEnd+1,check_rhs).join("")==="check_emission(check_rhs(sess,&rhs))" &&
    b.slice(span,top(b,";",span)).join("")==="letlhs_span=lhs_tt.span()" &&
    push.join("")==="rules.push(MacroRule::Func{lhs,lhs_span,rhs});" &&
    b.slice(pushEnd).join("")==="ifp.token==token::Eof{break;}ifletErr(e)=p.expect(exp_sep){returndummy_syn_ext(e.emit_err());}" &&
    result.slice(0,5).join("")==="letexp=MacroRulesMacroExpander{" && bodyFields.length===6,b.slice(lhs));
  const noEof=b.slice(block(b,arrow),rhs);
  const missing=noEof.find(x=>x.startsWith('"'));
  check(missing && noEof.includes("check_no_eof"),noEof);
  const empty=block(loop,after);
  const message=loop[loop.indexOf("span_err",after)+4];
  check(message?.startsWith('"'),loop.slice(after));
  check(stmts[11].join("").endsWith("unwrap_or(Transparency::fallback(macro_rules))"),stmts[11]);
  const selected=[...loop.slice(0,start+1),...b.slice(lhs,lhsEnd+1),...b.slice(arrow,block(b,block(b,arrow))),
    ...b.slice(rhs,check_rhs+1),...b.slice(span,argsIf),...push,...b.slice(pushEnd),...loop.slice(after-1,empty)];
  source.push(head.slice(0,open+1).join(" ")+args.map(a=>a.join(" ")).join(",")+head.slice(end-1).join(" ")+" {",
    ...[macro,sep,tokens,parser,rules].map(s=>s.join(" ")+";"),selected.join(" "),"let transparency = Transparency::fallback(macro_rules);",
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
    "        check_lhs_no_empty_seq(sess, delimited.tts);",
    "        "+binding(compute),
    '        rules.push(new MacroRule("Func", lhs, lhs_span, rhs));',
    "        if (p.check(exp.Eof)) break;",
    "        if (!p.eat(exp_sep)) return dummy_syn_ext();","    }",
    "    if (!rules.length) {","        let guar = sess.dcx().span_err(span, "+message+");","        return dummy_syn_ext(guar);","    }",
    "    let transparency = Transparency.fallback(macro_rules);",
    "    let expander: MacroRulesMacroExpander = { "+fields(bodyFields.flatMap(p=>[...p,","])).join(", ")+" };","    return expander;","}"];
}

export async function macroRulesFragment(input?:string) {
  const path="rustc_expand/src/mbe/macro_rules",file=resolve(import.meta.dir,"../compiler",path+".rs"),target=resolve(import.meta.dir,"../output",path+".partial.ts");
  const t=rustTokens(input??await Bun.file(file).text()),def=item(t,"enum","MacroRule"),expander=item(t,"struct","MacroRulesMacroExpander");
  const source=macroUses(t,["AstFragment","AstFragmentKind","ensure_complete_parse","parse_ast_fragment","Cow","ExtCtxt","DUMMY_NODE_ID","Transparency","transcribe","NamedParseResult","Recovery","ParseSess","TokenStream","TtParser","NodeId","Features","exp","Parser","Session","Edition","Ident","Span","MatcherLoc","RulePart","parse_one_tt"]);
  const func=parts(def.body).find(p=>p[0]==="Func");
  check(func && func[1]==="{",def.body);
  const members=parts(expander.body).filter(p=>["node_id","name","span","transparency","rules","macro_rules"].includes(p[0])).flatMap(p=>[...p,","]);
  source.push(def.head.join(" ")+" { "+func.join(" ")+" }",expander.head.join(" ")+" { "+members.join(" ")+" }");
  const out=['import { ExtCtxt, DUMMY_NODE_ID, Transparency, usize, Option, Some, None, Result, MatchResult, ErrorGuaranteed, tree_span, ast, Cow, TokenStream, ParseSess, NamedParseResult, TtParser, Recovery, parser_from_cx, Ok, Err, CanRetry, NodeId, Features, exp, Parser, Session, Edition, Ident, Span, MatcherLoc, RulePart, parse_one_tt, mbe, token, Vec, Locs, Triple, span as delim_span, check_emission, dummy_syn_ext, rustc_parse, macro_parser, AstFragment, AstFragmentKind, ensure_complete_parse, parse_ast_fragment, name } from "'+modulePath(target,resolve(import.meta.dir,"rules"))+'";',"",
    'export class MacroRule {','    constructor(public tag: "Func", public '+fields(func.slice(2,-1)).join(", public ")+') {}','}',"",
    "export interface MacroRulesMacroExpander {",...fields(members).map(f=>"    "+f.replace(": bool",": boolean")+","),"}","",
    ...tracker(t,source),...expansion(t,source),...matching(t,source),...compile(t,source),""];
  const eof=item(t,"fn","check_no_eof"),rhs=item(t,"fn","check_rhs");
  const message=eof.body.find(x=>x.startsWith('"')),error=rhs.body.find(x=>x.startsWith('"'));
  check(message && error && eof.body.join("").startsWith("ifp.token==token::Eof{leterr_sp=p.token.span.shrink_to_hi();") &&
    rhs.body.join("").startsWith("match*rhs{mbe::TokenTree::Delimited(..)=>Ok(()),"),eof.body);
  source.push(eof.tokens.join(" "),rhs.tokens.join(" "));
  out.push("function check_no_eof(sess: Session, p: Parser, msg: string): Option<ErrorGuaranteed> {",
    "    if (p.check(exp.Eof)) {","        let err_sp = Span.shrink_to_hi(p.token.span);",
    '        let guar = sess.dcx().struct_span_err(err_sp, '+message+').with_span_label(err_sp, msg).emit_err();',
    "        return Some(guar);","    }","    return None;","}","",
    "function check_rhs(sess: Session, rhs: mbe.TokenTree): Result<null, ErrorGuaranteed> {",
    '    if (rhs.tag !== "Delimited") return sess.dcx().span_err(tree_span(rhs), '+error+');',"    return None;","}","");
  out.push(...repetitions(t,source));
  const ts=out.join("\n");
  const report=checkSimilarity(path+".rs 片段",source.join("\n"),ts);
  return {target,ts,report};
}
if(import.meta.main) {
  const {target,ts,report}=await macroRulesFragment();
  console.log(report);
  await Bun.write(target,ts);
}
