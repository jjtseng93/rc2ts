import {groupEnd} from "./rust";
import {matchArms,top} from "./fragment";
import {primarySpan} from "./primary-span";
import {typeName} from "./record-fields";
import {shape,requireShape} from "./record-repetitions";
import type {RecordIndex} from "./record-index";
import {readDirective,type Directives} from "./use";

function check(test:unknown,what:string):asserts test{
  if(!test)throw SyntaxError("unverified expansion "+what);
}

export function expansionMatch(tokens:string[],index:(()=>RecordIndex)|undefined){
  if(!index||!tokens.includes("MacroExpanderResult")||!tokens.includes("is_keyword"))return;
  const d:Directives={uses:[],modules:[]};
  let i=0;
  while(tokens[i]==="use")i=readDirective(tokens,i,d);
  const open=top(tokens,"{",i);
  const p=shape(tokens.slice(i,open),
    "pub(crate) fn @fn(@cx: &mut ExtCtxt<'_>, @sp: Span, @tt: TokenStream,) -> MacroExpanderResult<'static>");
  if(!p||groupEnd(tokens,open)!==tokens.length)return;
  const next=top(tokens,"{",open+1);
  if(!shape(tokens.slice(open+1,next),
    "let mut @it = @tt.iter(); let mut @err = false; let @val = match @it.next()",p))return;
  const scope=index().scope;
  const sources=new Map(Object.entries({TokenStream:"rustc_ast::tokenstream",TokenTree:"rustc_ast::tokenstream",
    ExtCtxt:"rustc_expand::base",DummyResult:"rustc_expand::base",ExpandResult:"rustc_expand::base",
    MacroExpanderResult:"rustc_expand::base",Span:"rustc_span::span_encoding",kw:"rustc_span::symbol"}));
  const names:string[]=[];
  for(const u of d.uses){
    const b=scope.find(u.path),local=scope.find([u.local]);
    check(!u.vis&&!u.glob&&!u.extern&&b?.name===u.local&&local?.owner===b.owner&&local.name===b.name&&
      !names.includes(u.local)&&(u.local==="diagnostics"?b.kind==="mod"&&u.path.join("::")==="crate::diagnostics":
      sources.get(u.local)===b.owner.id),"import "+u.local);
    names.push(u.local);
  }
  check(names.length===sources.size+1,"imports");
  const end=groupEnd(tokens,next);
  const arms=matchArms(tokens.slice(next+1,end-1)),fallback=arms.pop();
  check(arms.length&&fallback?.pattern.join("")==="_","keyword match");
  requireShape(fallback.value,"{ @err = true; @default }",p);
  // Resolve the checked table only when expanding a matching macro.
  const {kw}:typeof import("../output/rustc_span/src/symbol.partial")=require("../output/rustc_span/src/symbol.partial");
  const choices=arms.map(({pattern,value})=>{
    const arm=shape(pattern,"Some(TokenTree::Token(@bind,_)) if @bind.is_keyword(kw::@keyword)");
    const key=arm?.keyword;
    check(key&&Object.hasOwn(kw,key)&&scope.find(["kw",key])?.symbolValue===kw[key as keyof typeof kw]&&
      /^(true|false)$/.test(value.join("")),"keyword guard");
    return "TokenTree.asToken(tree)?.token.is_keyword(kw."+key+") ? "+value[0]+" :";
  });
  requireShape(tokens.slice(end,-1),`; @err |= @it.next().is_some();
    if @err { @cx.dcx().emit_err(diagnostics::@diag { span: @sp }); }
    else { @cx.@set(@val); }
    ExpandResult::Ready(DummyResult::@factory(@sp))`,p);
  check(p.set==="set_trace_macros"&&p.factory==="any_valid"&&/^(true|false)$/.test(p.default),"result");
  const locals=[p.fn,p.cx,p.sp,p.tt,p.it,p.err,p.val,"tree",...names];
  check(new Set(locals).size===locals.length&&locals.every(k=>typeName(k)===k),"bindings");
  const text=primarySpan(scope,["diagnostics",p.diag],scope.find(["Span"])?.owner);
  return ['import { '+names.join(", ")+' } from "@rc2ts/expand";',"",
    "export function "+p.fn+"("+p.cx+": ExtCtxt, "+p.sp+": Span, "+p.tt+": TokenStream): MacroExpanderResult {",
    "    let "+p.it+" = "+p.tt+".iter();","    let "+p.err+" = false;",
    "    let tree = "+p.it+".next();","    let "+p.val+" = "+choices.join("\n        ")+"\n        ("+p.err+" = true, "+p.default+");",
    "    "+p.err+" = "+p.it+".next() !== null || "+p.err+";",
    "    if ("+p.err+") {","        "+p.cx+".dcx().emit_err(diagnostics.primary_span("+p.sp+", "+text+"));",
    "    } else {","        "+p.cx+"."+p.set+"("+p.val+");","    }","",
    "    return ExpandResult.Ready(DummyResult."+p.factory+"("+p.sp+"));","}",""].join("\n");
}
