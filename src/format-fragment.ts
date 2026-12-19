import {select} from "./projection";
import {formatLookup,placeholder,unknownTrait,invalidReferences,missingPlaceholders} from "./format-lookup";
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

// Retain the no-snippet path for cooked format strings.
function makeFormatArgs(t:Tokens,source:string[]){
  const fn=item(t,"fn","make_format_args"),b=fn.body;
  const extract=top(b,"ExprToSpannedString"),open=top(b,"=",extract)+1,close=groupEnd(b,open);
  const call=top(b,"expr_to_spanned_string",open+1),after=groupEnd(b,call+1);
  const match=top(b,"match",after),arms=top(b,"{",match);
  const [nl,plain]=matchArms(b.slice(arms+1,groupEnd(b,arms)-1));
  check(nl.pattern.join("")==="Ok(mutfmt)ifappend_newline" && plain.tokens.join("")==="Ok(fmt)=>fmt," &&
    b.slice(call+2,after-2).join("")==="ecx,efmt.clone()," && b[after-2].startsWith('"'),b.slice(call,arms));
  const pattern=nl.value[nl.value.indexOf("!")+2];
  check(nl.value.join("")==='{'+'fmt.symbol=Symbol::intern(&format!('+pattern+',fmt.symbol));fmt}' &&
    pattern==='"{}\\n"',nl.value);
  const fields=parts(b.slice(extract+2,groupEnd(b,extract+1)-1));
  const parser=top(b,"parser",close),loop=top(b,"while",parser),errors=top(b,"if",loop);
  const args=parts(b.slice(parser+8,groupEnd(b,parser+7)-1));
  check(args.length===5 && args[4].join("")==="parse::ParseMode::Format" &&
    b.slice(loop,errors).join("")==="whileletSome(piece)=parser.next(){if!parser.errors.is_empty(){break;}else{pieces.push(piece);}}letis_source_literal=parser.is_source_literal;",b.slice(parser,errors));
  const start=top(b,"template",errors)-2,each=top(b,"for",start),block=top(b,"{",each);
  const variants=top(b,"{",block+1),litEnd=groupEnd(b,top(b,"{",variants+1));
  const flush=groupEnd(b,block),done=groupEnd(b,top(b,"{",flush)),result=b.lastIndexOf("ExpandResult");
  check(b.slice(variants+1,litEnd).join("")==="parse::Piece::Lit(s)=>{unfinished_literal.push_str(s);}" &&
    b.slice(flush,done).join("")==="if!unfinished_literal.is_empty(){template.push(FormatArgsPiece::Literal(Symbol::intern(&unfinished_literal)));}",b.slice(flush,done));
  check(b.slice(result,result+8).join("")==="ExpandResult::Ready(Ok(FormatArgs{",b.slice(result));
  const ret=parts(b.slice(result+8,-3));
  const errorBody=top(b,"{",errors),note=top(b,"if",top(b,";",top(b,"InvalidFormatString",errorBody+1)));
  const noteEnd=groupEnd(b,top(b,"{",note));
  const diag=top(b,"InvalidFormatString",errorBody+1);
  check(b.slice(diag,note).join("")==="InvalidFormatString{span:sp,note_:None,label_:None,sugg_:None,desc:err.description,label1:err.label,};" &&
    b.slice(note,noteEnd).join("")==="ifletSome(note)=err.note{e.note_=Some(diagnostics::InvalidFormatStringNote{note});}",b.slice(diag,noteEnd));
  const unused=top(b,"unused",done),has=top(b,"if",unused);
  check(b.slice(unused,has).join("")==="unused=used.iter().enumerate().filter(|&(_,used)|!used).map(|(i,_)|{letnamed=matches!(args.explicit_args()[i].kind,FormatArgumentKind::Named(_));(args.explicit_args()[i].expr.span,named)}).collect::<Vec<_>>();lethas_unused=!unused.is_empty();",b.slice(unused,has));
  const lookup=formatLookup(b.slice(noteEnd,start)),place=placeholder(b.slice(litEnd,flush));
  check(b.slice(each-6,each).join("")==="letmutplaceholder_index=0;",b.slice(each-6,each));
  const selected=[...b.slice(0,open+1),...b.slice(call-8,after),";",...b.slice(match,arms+1),...nl.tokens,...plain.tokens,"}","}",
    ...b.slice(close,noteEnd),"}",...lookup.source,...b.slice(start,litEnd),...place.source,"}","}",...b.slice(flush,done),...select(b.slice(done,unused),"if !invalid_refs.is_empty(){report_invalid_references(ecx,&invalid_refs,&template,fmt_span,&args,parser);}"),...b.slice(unused-1,has+3),...select(b.slice(has+3),
      "let foreign_fmt_str=if append_newline{fmt_str.strip_suffix('\\n').unwrap_or(fmt_str)}else{fmt_str};",
      "report_missing_placeholders(ecx,unused,&used,&args,&pieces,&invalid_refs,str_style,foreign_fmt_str,uncooked_fmt_str.1.as_str(),fmt_span,macro_span.source_callsite(),is_source_literal,);}"),...b.slice(result)];
  source.push([...fn.head,"{",...selected,"}"].join(" "));
  const emit=(p:Tokens)=>p.join("").replaceAll("::",".").replace(":",": ");
  return ["export function make_format_args(","    ecx: ExtCtxt,","    input: MacroInput,","    append_newline: bool,","    macro_span: Span,",
    "): ExpandResult<Result<FormatArgs, ErrorGuaranteed>, void> {",
    "    let unexpanded_fmt_span = input.fmtstr.span;","    let { fmtstr: efmt, args, is_direct_literal } = input;",
    "    let { "+fields.map(emit).join(", ")+" }: ExprToSpannedString = (() => {",
    "        let mac = expr_to_spanned_string(ecx, efmt, "+b[after-2]+");",
    "        let fmt = mac;","        if (append_newline) {",
    "            fmt.symbol = Symbol.intern(format("+pattern+", fmt.symbol));","        }","        return fmt;","    })();",
    "    let str_style = fmt_style === null ? null : Number(fmt_style);","    fmt_str = as_str(fmt_str);","    let fmt_snippet = null;",
    "    let parser = parse.Parser.new("+args.map(emit).join(", ")+");",
    "    let pieces: Vec<parse.Piece> = [];","    for (let piece; (piece = parser.next());) {",
    "        if (parser.errors.length) break;","        pieces.push(piece);","    }",
    "    let is_source_literal = parser.is_source_literal;",
    "    if (parser.errors.length) {","        let err = parser.errors[0];",
    "        let sp = is_source_literal ? from_inner(fmt_span, InnerSpan.new(err.span.start, err.span.end)) : fmt_span;",
    "        let e = diagnostics.InvalidFormatString({","            span: sp, note_: null, label_: null, sugg_: null,",
    "            desc: err.description, label1: err.label,","        });",
    "        if (err.note) e.note_ = diagnostics.InvalidFormatStringNote({note: err.note});",
    "        throw diagnostics.error(e);","    }",
    ...lookup.code.map(v=>"    "+v),
    "    let template: Vec<FormatArgsPiece> = [];",'    let unfinished_literal = String.new();',
    "    let placeholder_index = 0;","    for (let piece of pieces) {",...place.code.map(v=>"        "+v),"    }",
    "    if (!unfinished_literal.is_empty()) {","        template.push(FormatArgsPiece.Literal(Symbol.intern(unfinished_literal)));","    }",
    "    if (invalid_refs.length) report_invalid_references(ecx, invalid_refs, template, fmt_span, args, parser);",
    "    let unused = [];", "    for (let i = 0; i < args.explicit_args().length; i++) {","        if (used.has(i)) continue;",
    '        let named = args.explicit_args()[i].kind.tag === "Named";',
    "        unused.push({span: args.explicit_args()[i].expr.span, named});","    }",
    "    let has_unused = unused.length !== 0;","    if (has_unused) {",
    '        let foreign_fmt_str = append_newline && fmt_str.endsWith("\\n") ? fmt_str.slice(0, -1) : fmt_str;',
    "        report_missing_placeholders(ecx, unused, used, args, pieces, invalid_refs, str_style, foreign_fmt_str,",
    "            uncooked_fmt_str[1], fmt_span, macro_span, is_source_literal);","    }",
    "    return ExpandResult.Ready(Ok({",...ret.map(p=>"        "+emit(p)+","),"    }));","}",""];
}

// Project the Ready/Ok path. The current Result adapter throws on errors.
function expandFormatArgs(t:Tokens,source:string[]){
  const impl=item(t,"fn","expand_format_args_impl"),b=impl.body;
  const parse=b.indexOf("parse_args"),parsed=groupEnd(b,parse+1);
  const make=b.indexOf("make_format_args"),made=groupEnd(b,make+1);
  const inner=top(b,"match",made),arm=top(b,"{",inner);
  const [ok]=matchArms(b.slice(arm+1,groupEnd(b,arm)-1));
  check(b.slice(0,parse).join("")==="sp=ecx.with_def_site_ctxt(sp);ExpandResult::Ready(match" &&
    b.slice(parsed,make).join("")==="{Ok(input)=>{letExpandResult::Ready(mac)=" &&
    b.slice(made,arm).join("")==="else{returnExpandResult::Retry(());};matchmac" &&
    ok.pattern.join("")==="Ok(format_args)" && ok.value.join("")==="{MacEager::expr(ecx.expr(sp,ExprKind::FormatArgs(Box::new(format_args))))}",b);
  source.push([...impl.head,"{",...b.slice(0,made),";",...b.slice(inner,arm+1),...ok.tokens,"}","}","}",")","}"].join(" "));
  const emit=(p:Tokens)=>p.join("").replaceAll("::",".").replaceAll(",",", ");
  function signature(fn:typeof impl){
    const start=top(fn.head,"("),end=groupEnd(fn.head,start);
    const args=parts(fn.head.slice(start+1,end-1)).map(p=>p.join("").replace(/^mut/,"").replace("&'cxmutExtCtxt<'_>","ExtCtxt").replace(":",": "));
    check(fn.head.slice(end).join("")==="->MacroExpanderResult<'cx>",fn.head);
    return "function "+fn.head[1]+"("+args.join(", ")+"): MacroExpanderResult {";
  }
  const out=[signature(impl),"    "+emit(b.slice(0,top(b,";")+1)).replace("="," = "),
    "    let input = "+emit(b.slice(parse,parsed))+";",
    "    let mac = "+emit(b.slice(make,made))+";","    let format_args = mac;",
    "    return ExpandResult.Ready("+emit(ok.value.slice(1,-1))+");","}",""];
  for(const name of ["expand_format_args","expand_format_args_nl"]){
    const fn=item(t,"fn",name);
    check(/^expand_format_args_impl\(ecx,sp,tts,(true|false)\)$/.test(fn.body.join("")),fn.body);
    source.push(fn.tokens.join(" "));
    out.push("export "+signature(fn),"    return "+emit(fn.body)+";","}","");
  }
  return out;
}

export async function formatFragment(input?:string){
  const path="rustc_builtin_macros/src/format",file=resolve(import.meta.dir,"../compiler",path+".rs"),target=resolve(import.meta.dir,"../output",path+".partial.ts");
  const t=rustTokens(input??await Bun.file(file).text());
  const source=macroUses(t,["Range","TokenStream","Expr","ExprKind","FormatArgument","FormatArgumentKind","FormatArguments","FormatArgPosition","FormatArgPositionKind","FormatTrait","FormatCount","FormatAlignment","FormatSign","FormatDebugHex","FormatPlaceholder","FormatOptions","Ident","InnerSpan","token","PResult","exp","Span","FormatArgs","FormatArgsPiece","ErrorGuaranteed","Symbol","ExprToSpannedString","expr_to_spanned_string","parse"]);
  const out=['import { TokenStream, Expr, FormatArgumentKind, FormatArguments, FormatArgPosition, FormatArgPositionKind, FormatTrait, FormatCount, FormatAlignment, FormatSign, FormatDebugHex, Range, usize, Option, Ident, indexOk, Err, indices, dedup, token, PResult, exp, Span, ExtCtxt, Box, bool, looks, tag, string_literal, invalid, FormatArgs, FormatArgsPiece, ErrorGuaranteed, Symbol, ExprToSpannedString, expr_to_spanned_string, parse, Vec, ExpandResult, Result, Ok, String, format, diagnostics, from_inner, InnerSpan, as_str, ExprKind, MacEager, MacroExpanderResult } from "'+modulePath(target,resolve(import.meta.dir,"format"))+'";',"",
    ...parseArgs(t,source),"let traits: Map<string, FormatTrait>;","",...makeFormatArgs(t,source),...unknownTrait(t,source),...missingPlaceholders(t,source),...invalidReferences(t,source),...expandFormatArgs(t,source)];
  const ts=out.join("\n");
  const report=checkSimilarity(path+".rs 片段",source.join("\n"),ts);
  return {target,report,ts};
}
if(import.meta.main){
  const {target,report,ts}=await formatFragment();
  console.log(report);
  await Bun.write(target,ts);
}
