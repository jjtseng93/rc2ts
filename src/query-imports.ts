// Produce the token groups passed to a query callback. The calling macro's
// own macro_rules pattern must match these tokens before we index any items.
// Documentation comments and analyzer-only hints are outside the import pass.
import { groupEnd } from "./rust";
import { interpolate } from "./quote-imports";

function block(t:string[],i:number) {
  return t.slice(i+1,groupEnd(t,i)-1);
}
function body(t:string[],name:string) {
  const pos=t.findIndex((v,i)=>v==="fn" && t[i+1]===name);
  return pos<0 ? [] : block(t,t.indexOf("{",pos));
}
function template(t:string[],stream:string) {
  const pos=t.findIndex((v,i)=>v===stream && t.slice(i+1,i+7).join("")===".extend(quote!{");
  return pos<0 ? [] : block(t,pos+6);
}
function matchesResult(t:string[],ok:string,error:string) {
  let i=1;
  while (t[i+1]==="::") i+=2;
  if (t[i]!==ok || t[i+1]!=="<" || t.at(-1)!==">") return false;
  let depth=0;
  for (let j=i+2;j<t.length-1;j++) {
    if (["(","[","{"].includes(t[j])) j=groupEnd(t,j)-1;
    else if (t[j]==="<") depth++;
    else if (t[j]===">") depth--;
    else if (!depth && t[j]===",") return t[j+1]===error && j===t.length-3;
  }
  return false;
}

export function queryArguments(source:string[],fn:string,args:string[],groups:string[]) {
  const code=body(source,fn);
  const output=code.lastIndexOf("quote");
  if (output<0 || groups.length!==2) return;
  const result=block(code,output+2);
  const streams=groups.map(g=>{
    const i=result.indexOf(g);
    return i>=0 && result[i+1]==="{" && result[i+2]==="#" && result[i+4]==="}" ? result[i+3] : "";
  });
  const query=template(code,streams[0]), other=template(code,streams[1]);
  if (!query.length || !other.length) return;
  const input=source.join(" ");
  const kinds=[...input.matchAll(/parse :: < kw :: (\w+) > \( \) \. is_(ok|err) \( \)/g)];
  const keyword=kinds.find(m=>m[2]==="err")?.[1], non=kinds.find(m=>m[2]==="ok")?.[1];
  if (!keyword || !non || !input.includes("parse_macro_input ! ( input as List < QueryEntry > )")) return;
  const modifiers=body(source,"make_modifiers_stream");
  const span=modifiers.indexOf("quote_spanned");
  const desc=modifiers.indexOf("quote");
  if (span<0 || desc<0) return;
  const modifierTemplate=block(modifiers,span+2).slice(2);
  const description=block(modifiers,desc+2);
  const flags=[...modifiers.join(" ").matchAll(/let (\w+) = \1 \. is_some \( \) ;/g)].map(m=>m[1]);
  const predicate=body(source,"returns_error_guaranteed").join(" ");
  const ok=/ident == "(\w+)"/.exec(predicate)?.[1];
  const err=/is_ident \( "(\w+)" \)/.exec(predicate)?.[1];
  if (!ok || !err || !flags.length || !code.join(" ").includes("ReturnType :: Default => quote ! { -> ( ) }")) return;
  const entries:string[]=[], extras:string[]=[];
  const names=new Set<string>();
  for (let i=0;i<args.length;) {
    const attrs:string[]=[];
    while (args[i]==="#" && args[i+1]==="[" && args[i+2]==="doc") {
      const end=groupEnd(args,i+1);
      attrs.push(...args.slice(i,end));
      i=end;
    }
    const kind=args[i++], name=args[i++];
    if (!name || !/^[\p{ID_Start}_][\p{ID_Continue}_]*$/u.test(name) || names.has(name)) return;
    names.add(name);
    const env=new Map<string,string[]>([["doc_comments",attrs],["name",[name]]]);
    if (kind===non) {
      extras.push(...interpolate(other,env));
      continue;
    }
    if (kind!==keyword || args[i]!=="(") return;
    const key=block(args,i);
    i=groupEnd(args,i);
    const colon=key.indexOf(":");
    if (colon<1 || colon===key.length-1) return;
    env.set("key_pat",key.slice(0,colon));
    env.set("key_ty",key.slice(colon+1,key.at(-1)==="," ? -1 : key.length));
    const start=i;
    while (i<args.length && args[i]!=="{") i=["(","["].includes(args[i])?groupEnd(args,i):i+1;
    if (i===args.length || (i!==start && args[start]!=="->")) return;
    const ret=i===start ? ["->","(",")"] : args.slice(start,i);
    env.set("return_ty",ret);
    env.set("returns_error_guaranteed",[String(matchesResult(ret,ok,err))]);
    const fields=block(args,i);
    i=groupEnd(args,i);
    const enabled=new Set<string>();
    for (let j=0;j<fields.length;) {
      const field=fields[j++];
      if (enabled.has(field)) throw new SyntaxError("重複查詢修飾詞 "+field);
      enabled.add(field);
      if (field==="desc" && fields[j]==="{") {
        env.set("desc_expr_list",block(fields,j));
        env.set("desc",interpolate(description,env));
        j=groupEnd(fields,j);
      } else if (!flags.includes(field)) return;
    }
    if (!enabled.has("desc")) throw new SyntaxError("查詢缺少說明 "+name);
    if (enabled.has("feedable") && enabled.has("eval_always")) throw new SyntaxError("查詢修飾詞衝突 "+name);
    for (const flag of flags) env.set(flag,[String(enabled.has(flag))]);
    env.set("modifiers_stream",interpolate(modifierTemplate,env));
    entries.push(...interpolate(query,env));
  }
  return [groups[0],"{",...entries,"}",groups[1],"{",...extras,"}"];
}
