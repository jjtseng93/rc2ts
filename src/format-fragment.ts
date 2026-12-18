import {resolve} from "node:path";
import {item,matchArms,parts,top} from "./fragment";
import {groupEnd,rustTokens} from "./rust";
import {modulePath} from "./modules";
import {macroUses} from "./mbe-fragment";
import {checkSimilarity} from "./similarity";
import {blockLines,expression} from "./stmt-fragment";

type Tokens=string[];
function check(ok:unknown,t:Tokens):asserts ok {
  if(!ok)throw SyntaxError("不支援的格式巨集 "+t.slice(0,40).join(" "));
}

// Keep the successful argument construction, and stop at the original
// diagnostic guards instead of attempting rustc's error recovery.
function argument(v:Tokens){
  const at=top(v,"if",1),open=top(v,"{",at),end=groupEnd(v,open);
  const guard=v.slice(at+1,open).join("");
  const named=guard==="letSome((_,prev))=args.by_name(ident.name)";
  check(named || guard==="!args.named_args().is_empty()",v);
  const error=v.slice(open+1,end).find((_,i,a)=>a[i-2]==="diagnostics" && a[i-1]==="::");
  check(error && v[end]==="args",v);
  const code=blockLines(v.slice(1,at));
  code.push("if ("+(named?"args.by_name(ident.name)":"args.named_args().length")+") invalid("+JSON.stringify(error)+");",
    ...blockLines(v.slice(end,-1)));
  return {code,tokens:[...v.slice(0,open+1),"}",...v.slice(end)]};
}

function parseArgs(t:Tokens,source:string[]){
  const def=item(t,"struct","MacroInput"),fn=item(t,"fn","parse_args"),b=fn.body;
  const at=top(b,"match"),open=top(b,"{",at),end=groupEnd(b,open);
  const [empty,str,other]=matchArms(b.slice(open+1,end-1));
  check(empty.pattern.join("")==="token::Eof" && empty.value.includes("FormatRequiresString") &&
    str.pattern.join("")==="token::Literal(token::Lit{kind:token::Str|token::StrRaw(_),..})" && other.pattern.join("")==="_",b);
  const loop=top(b,"while",end),start=top(b,"{",loop),last=groupEnd(b,start);
  const comma=top(b,"{",start+1),recover=top(b,"match",comma+1),arms=top(b,"{",recover);
  check(b.slice(start+1,comma).join("")==="if!p.eat(exp!(Comma))" &&
    b.slice(recover+1,arms).join("")==="p.expect(exp!(Comma))",b.slice(start));
  const next=groupEnd(b,comma),match=top(b,"match",next),args=top(b,"{",match);
  const [named,positional]=matchArms(b.slice(args+1,groupEnd(b,args)-1));
  check(named.pattern.join("")==="Some((ident,_))ifp.look_ahead(1,|t|*t==token::Eq)" &&
    positional.pattern[0]==="_" && b.slice(match+1,args).join("")==="p.token.ident()",named.pattern);
  const lhs=argument(named.value),rhs=argument(positional.value);
  const tail=b.slice(last);
  check(tail.join("")==="letis_direct_literal=matches!(fmtstr.kind,ExprKind::Lit(_));Ok(MacroInput{fmtstr,args,is_direct_literal})",tail);
  const projected=[...b.slice(0,recover),...b.slice(recover+1,arms),"?",";","}",...b.slice(next,args+1),
    ...named.pattern,"=>",...lhs.tokens,"_","=>",...rhs.tokens,"}","}",...tail];
  source.push(def.tokens.join(" "),fn.head.join(" ")+" { "+projected.join(" ")+" }");
  const before=blockLines(b.slice(0,top(b,";")+1));
  const init=blockLines(b.slice(end+1,loop));
  check(b.slice(next,match).join("")==="first=false;ifp.token==token::Eof{break;}",b.slice(next));
  const indent=(lines:string[])=>lines.map(s=>"            "+s);
  return ["export interface MacroInput {",...parts(def.body).map(p=>"    "+p.join("").replace(":",": ")+","),"}","",
    "export function parse_args(ecx: ExtCtxt, sp: Span, tts: TokenStream): PResult<MacroInput> {",
    ...before.map(l=>"    "+l),'    if (tag(p.token.kind) === token.Eof) invalid("FormatRequiresString");',
    "    let fmtstr = string_literal(p.token.kind) ? "+expression(str.value.slice(1,-1))+" : "+expression(other.value)+";",
    ...init.map(l=>"    "+l),"    while (tag(p.token.kind) !== token.Eof) {",
    "        if (!p.eat(exp.Comma)) {","            if (first) p.clear_expected_token_types();",
    "            "+expression(b.slice(recover+1,arms))+";","        }",
    "        first = false;","        if (p.token.kind === token.Eof) break;",
    "        let ident = p.token.ident()?.id;","        if (ident && p.look_ahead(1, looks(token.Eq))) {",
    ...indent(lhs.code),"        } else {",...indent(rhs.code),"        }","    }",
    '    let is_direct_literal = fmtstr.kind.tag === "Lit";',"    return { fmtstr, args, is_direct_literal };","}",""];
}

export async function formatFragment(input?:string){
  const path="rustc_builtin_macros/src/format",file=resolve(import.meta.dir,"../compiler",path+".rs"),target=resolve(import.meta.dir,"../output",path+".partial.ts");
  const t=rustTokens(input??await Bun.file(file).text());
  const source=macroUses(t,["TokenStream","Expr","ExprKind","FormatArgument","FormatArgumentKind","FormatArguments","token","PResult","exp","Span"]);
  const out=['import { TokenStream, Expr, FormatArgumentKind, FormatArguments, token, PResult, exp, Span, ExtCtxt, Box, bool, looks, tag, string_literal, invalid } from "'+modulePath(target,resolve(import.meta.dir,"format"))+'";',"",
    ...parseArgs(t,source)];
  const ts=out.join("\n");
  const report=checkSimilarity(path+".rs 片段",source.join("\n"),ts);
  return {target,report,ts};
}
if(import.meta.main){
  const {target,report,ts}=await formatFragment();
  console.log(report);
  await Bun.write(target,ts);
}
