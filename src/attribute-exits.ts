import {groupEnd,identifierToken} from "./rust";
import {bind,identityPairs} from "./attribute-rewrite";

type Load=(path:string[])=>{tokens:string[]}|undefined;
export type ExitContext={
  ordinary:boolean;
  tail:string[];
  load:Load;
  stream?:string;
  module:string[];
};

function matches(t:string[],i:number,...parts:string[]) {
  return parts.every((v,j)=>t[i+j]===v);
}

// A function ending in a simple call with a path argument cannot satisfy
// an AST matcher requiring an async expression or a call inside that call.
function pathArgument(t:string[]) {
  const end=t.length-1;
  if(t[end]!==")") return false;
  let i=end-1;
  if(!identifierToken(t[i])) return false;
  while(t[i-1]==="::" && identifierToken(t[i-2])) i-=2;
  return t[i-1]==="(" && identifierToken(t[i-2]) && ["{",";","}"].includes(t[i-3]);
}

function methodBody(t:string[],owner:string,name:string) {
  const bodies:string[][]=[];
  for(let i=0;i<t.length;i++) {
    if(t[i]!=="impl") continue;
    const open=t.indexOf("{",i);
    if(open<0) break;
    const header=t.slice(i+1,open);
    if(header.includes("for") || !header.includes(owner)) continue;
    const end=groupEnd(t,open);
    for(let j=open+1;j<end-1;j++) {
      if(t[j]==="{") { j=groupEnd(t,j)-1; continue; }
      if(!matches(t,j,"fn",name,"(")) continue;
      const block=t.indexOf("{",j+3);
      if(block<0 || block>=end) return;
      const param=t[j+3];
      if(!t.slice(j+4,block).includes("ItemFn") || !t.slice(j+4,block).includes("Option")) return;
      bodies.push([param,...t.slice(block+1,groupEnd(t,block)-1)]);
    }
    i=end-1;
  }
  if(bodies.length===1) return bodies[0];
}

// Establish the necessary conditions for Some from the method body, not
// from the spelling of the method or the crate providing the attribute.
function rejectsPathArgument(t:string[],i:number,ctx:ExitContext,parsed:string) {
  if(!ctx.ordinary || !pathArgument(ctx.tail)) return;
  const guard=bind(t,i,"if let Some(__binding) = __module::__owner::__fn(&__input) {",{__input:parsed});
  if(!guard) return;
  const {__module,__owner,__fn}=guard.values;
  const module=ctx.load([__module]);
  const body=module && methodBody(module.tokens,__owner,__fn);
  if(!body) return;
  const start=bind(body,1,`
    if __arg.sig.asyncness.is_some() { return None; }
    let __block = &__arg.block;
    let __items = __block.stmts.iter().filter_map(`,{__arg:body[0]});
  if(!start) return;
  const tail=bind(body,groupEnd(body,start.end-1),`;
    let (__stmt, __last) = __block.stmts.iter().rev().find_map(|__s| {
      if let Stmt::Expr(__expr, __semi) = __s { Some((__s, __expr)) } else { None }
    })?;
    if let Expr::Async(__async) = __last {`,start.values);
  if(!tail) return;
  const call=bind(body,groupEnd(body,tail.end-1),`
    let (__callee, __args) = match __last {
      Expr::Call(ExprCall { func, args, .. }) => (func, args),
      _ => return None,
    };`,tail.values);
  if(!call) return;
  // Permit only additional rejection tests before inspecting the argument.
  const path=bind(body,call.end,`
    let __path = match __callee.as_ref() {
      Expr::Path(__p) => &__p.path,
      _ => return None,
    };
    if !__format(__path).ends_with(`,call.values);
  if(!path || !body[path.end]?.startsWith('"')) return;
  const arg=bind(body,path.end+1,`)
    { return None; }
    if __args.is_empty() { return None; }
    if let Expr::Async(__other) = &__args[0] {`,path.values);
  if(!arg) return;
  if(!bind(body,groupEnd(body,arg.end-1),`
    let __nested = match &__args[0] {
      Expr::Call(ExprCall { func, .. }) => func,
      _ => return None,
    };`,arg.values)) return;
  return groupEnd(t,guard.end-1);
}

// Verify the source of the flag instead of relying on its spelling.
// Only the signature's asyncness field is absent for an ordinary function.
export function syncFlag(t:string[],before:number,expr:string[]) {
  if(expr.length!==5 || !matches(expr,1,".","is_some","(",")")) return false;
  const name=expr[0];
  for(let i=0;i<before;i++) {
    if(!matches(t,i,"let","Signature","{")) continue;
    const end=groupEnd(t,i+2);
    if(end>before || t[end]!=="=") continue;
    const fields=t.slice(i+3,end-1);
    const at=fields.indexOf("asyncness");
    if(at<0 || at && fields[at-1]!==",") continue;
    if(fields[at+1]===":" ? fields[at+2]!==name : name!=="asyncness") continue;
    return !t.slice(end,before).some((v,k)=>v===name && (t[end+k-1]==="let" || t[end+k-1]==="mut" || t[end+k+1]==="="));
  }
  return false;
}

export type SkipCheck={key:string;list:string;module:string[];none:Set<string>};
function preservesParameterNames(t:string[],before:number,skip:SkipCheck) {
  const {list,module,none}=skip;
  if(!identityPairs(t,before,list,none)) return false;
  const start=t.findLastIndex((v,i)=>i<before && v==="let" && t[i+1]===list);
  const equal=t.indexOf("=",start);
  const source=bind(t,equal,`= __params.clone().into_iter().flat_map(|__p| match __p {
    FnArg::Typed(PatType { pat, ty, .. }) => { __names(*pat,`);
  if(!source) return false;
  const after=groupEnd(t,t.indexOf("flat_map",equal)+1);
  if(!matches(t,after,".","map","(")) return false;
  const fn=module.findIndex((s,i)=>s==="fn" && module[i+1]===source.values.__names);
  if(fn<0 || !matches(module,fn+4,":","Pat",",")) return false;
  const open=module.indexOf("{",fn);
  return !!bind(module,open,`{ match __pattern {
    Pat::Ident(PatIdent { ident, .. }) => Box::new(iter::once((ident, __info))),`,
    {__pattern:module[fn+3],__info:module[fn+7]});
}

// Follow a local Parse implementation that reads a function header and
// keeps the braced body as tokens. Do not assume a custom parser accepts
// an item merely because the result has a field named sig.
function tokenBodyParser(t:string[],type:string) {
  for(let i=0;i<t.length;i++) {
    if(["(","{","["].includes(t[i])) { i=groupEnd(t,i)-1; continue; }
    const head=bind(t,i,"impl Parse for __type { fn parse(__src: ParseStream",{__type:type});
    if(!head) continue;
    const start=head.end+(matches(t,head.end,"<","'","_",">") ? 4 : 0);
    const header=bind(t,start,") -> syn::Result<Self> {") ?? bind(t,start,") -> Result<Self> {");
    if(!header) return false;
    const fields=new Set<string>();
    const env=head.values;
    let at=header.end;
    for(const declaration of [
      "let __field = __src.call(Attribute::parse_outer)?;",
      "let __field: Visibility = __src.parse()?;",
      "let __field: Signature = __src.parse()?;",
      "let __field = __src.call(Attribute::parse_inner)?;",
    ]) {
      const step=bind(t,at,declaration,env);
      if(!step || fields.has(step.values.__field) || step.values.__field===env.__src) return false;
      if(declaration.includes("Signature") && step.values.__field!=="sig") return false;
      fields.add(step.values.__field);
      at=step.end;
    }
    const body=bind(t,at,`let __group;
      let __brace = syn::braced!(__group in __src);
      let __tokens: TokenStream = __group.call(|__buf| __buf.parse())?;
      Ok(Self {`,env);
    if(!body) return false;
    const {__group,__brace,__tokens}=body.values;
    if(fields.has(__group) || __group===env.__src || __brace===__group) return false;
    fields.add(__brace);
    fields.add(__tokens);
    if(fields.size!==6) return false;
    at=body.end;
    while(fields.delete(t[at])) {
      at++;
      if(t[at]!==",") break;
      at++;
    }
    return !fields.size && matches(t,at,"}",")","}","}");
  }
  return false;
}

export function checkedExits(t:string[],ctx:ExitContext,options:string,flags:Set<string>,fallback:boolean,skip?:SkipCheck) {
  const checks:string[]=[];
  let parsed:string|undefined;
  const knownFalse=new Set(flags);
  let stream=ctx.stream;
  for(let i=0;i<t.length;i++) {
    if(t[i+1]==="=" || t[i-1]==="mut" || t[i-1]==="let") {
      knownFalse.delete(t[i]);
      if(t[i]===stream) stream=undefined;
      if(t[i]===parsed && t[i-1]!=="let") parsed=undefined;
    }
    // Rust code within a quote is output, not a branch in the renderer.
    if(["quote","quote_spanned","parse_quote"].includes(t[i]) && t[i+1]==="!" && ["(","{","["].includes(t[i+2])) {
      i=groupEnd(t,i+2)-1;
      continue;
    }
    if(t[i-1]==="." && ["filter","filter_map","map"].includes(t[i]) && matches(t,i+1,"(","|")) {
      // The closure's returns do not exit the function that owns it.
      i=groupEnd(t,i+1)-1;
      continue;
    }
    if(t[i]==="parse_macro_input" && t[i+1]==="!") {
      // This macro returns a diagnostic directly on failure, bypassing
      // the renderer. Only trust the original item stream.
      const parse=bind(t,i,"parse_macro_input!(__stream as __type)");
      if(!parse || !stream || parse.values.__stream!==stream || !matches(t,i-2,"syn","::")) return;
      if(parse.values.__type!=="ItemFn") {
        const source=ctx.load(ctx.module);
        if(!source || !tokenBodyParser(source.tokens,parse.values.__type)) return;
        checks.push("token-body-parser");
      }
      i=parse.end-1;
      continue;
    }
    if(t[i]==="let") {
      if(parsed===t[i+1]) parsed=undefined;
      const parse=bind(t,i,"let __parsed = syn::parse::<ItemFn>(__item)?;");
      if(parse && fallback && parse.values.__item===stream) {
        parsed=parse.values.__parsed;
        checks.push("parse-fallback");
        i=parse.end-1;
        continue;
      }
    }
    if(t[i]==="if" && ctx.ordinary) {
      if(knownFalse.has(t[i+1]) && t[i+2]==="{") {
        checks.push("synchronous");
        i=groupEnd(t,i+2)-1;
        continue;
      }
      if(parsed && matches(t,i+1,parsed,".","sig",".","constness",".","is_some","(",")","{")) {
        checks.push("non-const");
        i=groupEnd(t,i+10)-1;
        continue;
      }
      const end=parsed && rejectsPathArgument(t,i,ctx,parsed);
      if(end) {
        checks.push("path-argument");
        i=end-1;
        continue;
      }
    }
    if(skip && t[i]==="for") {
      const guard=bind(t,i,`for __skip in &__options.__key {
        if !__list.iter().map(|(__user, _)| __user).any(|__y| __y == __skip) {
          return quote_spanned! {`,{__options:options,__key:skip.key,__list:skip.list});
      if(guard) {
        const end=groupEnd(t,guard.end-1);
        if(!matches(t,end,";","}","}") || !preservesParameterNames(t,i,skip)) return;
        checks.push("declared-parameters");
        i=end+2;
        continue;
      }
    }
    if(t[i]==="return" || t[i]==="?") return;
  }
  return checks;
}
