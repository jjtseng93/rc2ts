import { groupEnd, itemEnd } from "./rust";
import { visibility } from "./use";
import { interpolate } from "./quote-imports";

// Find separators at the current level of a Rust type or item signature.
// Parenthesized Fn arguments, tuple patterns and generic commas stay grouped.
function boundary(t:string[],start:number,stop:string[]) {
  let depth=0;
  for (let i=start;i<t.length;i++) {
    if (!depth && stop.includes(t[i])) return i;
    if (t[i]==="<") depth++;
    if (t[i]===">" && --depth<0) return -1;
    if (["(","[","{"].includes(t[i])) i=groupEnd(t,i)-1;
  }
  return depth ? -1 : t.length;
}

function signature(t:string[],pattern:string) {
  const open=boundary(t,2,["("]);
  if (open<0 || open===t.length) return;
  const end=groupEnd(t,open);
  const result=t.slice(0,open+1);
  for (let i=open+1,n=0;i<end-1;n++) {
    const next=boundary(t,i,[",",")"]);
    if (next<=i || next>=end) return;
    const arg=t.slice(i,next);
    const colon=arg.indexOf(":");
    if (colon<0) {
      if (!arg.includes("self")) return;
      if (arg[0]==="mut") arg.shift();
      result.push(...arg);
    } else {
      const pat=arg.slice(0,colon);
      if (pat[0]==="ref") pat.shift();
      if (pat[0]==="mut") pat.shift();
      const simple=pat[0]!=="_" && /^(?:r#)?[\p{ID_Start}_][\p{ID_Continue}_]*$/u.test(pat[0]) &&
        (pat.length===1 || pat[1]==="@");
      result.push(simple ? pat[0] : pattern.replace("{idx}",String(n)),...arg.slice(colon));
    }
    if (t[next]===",") result.push(",");
    i=next+1;
  }
  return result.concat(t.slice(end-1));
}

function headers(items:string[],allowed:Set<string>,pattern:string) {
  const result:string[]=[];
  for (let i=0;i<items.length;) {
    if (items[i]==="#" && items[i+1]==="[") {
      const end=groupEnd(items,i+1);
      if (allowed.has(items[i+2])) result.push(...items.slice(i,end));
      i=end;
      continue;
    }
    if (items[i]==="fn") {
      const body=boundary(items,i+2,["{",";"]);
      if (body<0 || items[body]!=="{") return;
      const header=signature(items.slice(i,body),pattern);
      if (!header) return;
      result.push(...header,";");
      i=groupEnd(items,body);
    } else if (items[i]==="const" || items[i]==="type") {
      const eq=boundary(items,i+2,["=",";"]);
      if (eq<0 || items[eq]!=="=") return;
      result.push(...items.slice(i,eq),";");
      i=eq+1;
      while (i<items.length && items[i]!==";") i=["(","[","{"].includes(items[i]) ? groupEnd(items,i) : i+1;
      if (items[i++]!==";") return;
    } else if (items[i+1]==="!") {
      const end=itemEnd(items,i);
      result.push(...items.slice(i,end));
      i=end;
    } else return;
  }
  return result;
}

// Only handle attribute macros whose Parse implementations read a trait path
// and an inherent impl, then use a mapped list of headers in their final quote.
export function traitExpander(tokens:string[],fn:string) {
  const start=tokens.findIndex((t,i)=>t==="fn" && tokens[i+1]===fn);
  if (start<0) return;
  const open=tokens.indexOf("{",start);
  if (open<0) return;
  const body=tokens.slice(open+1,groupEnd(tokens,open)-1);
  const q=body.lastIndexOf("quote");
  if (q<0 || body[q+1]!=="!" || body[q+2]!=="{") return;
  const end=groupEnd(body,q+2);
  if (body.slice(end).join("")!==".into()") return;
  const template=body.slice(q+3,end-1);
  const code=body.slice(0,q).join(" ");
  const bindings=/^let (\w+) \{ (\w+) , (\w+) \} = parse_macro_input ! \( \w+ as \1 \) ; let (\w+) \{ (\w+) , (\w+) , (\w+) , (\w+) , (\w+) \} = parse_macro_input ! \( \w+ as \4 \) ; let (\w+) : Vec < _ > = \8 \. iter \( \) \. map \(/.exec(code);
  if (!bindings || !code.endsWith("} ) . collect ( ) ;")) return;
  const [,attr,vis,path,input,attrs,gen,ty,items,wc,head]=bindings;
  const source=tokens.join(" ");
  if (!source.includes("impl Parse for "+attr+" {") || !source.includes("impl Parse for "+input+" {") ||
      !source.includes("Token ! [ trait ]") || !source.includes("Token ! [ impl ]") ||
      !source.includes("Ok ( "+input+" { "+[attrs,gen,ty,items,wc].join(" , ")+" } )")) return;
  for (const kind of ["Fn","Const","Type","Macro"]) {
    if (!code.includes("ImplItem :: "+kind+" (") || !code.includes("TraitItem :: "+kind+" (")) return;
  }
  const scrub=/attrs : (\w+) \( & \w+ \. attrs \)/.exec(code);
  const sig=/sig : (\w+) \( \w+ \. sig \. clone \( \) \)/.exec(code);
  if (!scrub || !sig) return;
  function helper(name:string) {
    const index=tokens.findIndex((t,i)=>t==="fn" && tokens[i+1]===name);
    if (index<0) return "";
    const brace=tokens.indexOf("{",index);
    return tokens.slice(brace,groupEnd(tokens,brace)).join(" ");
  }
  const allowed=new Set([...helper(scrub[1]).matchAll(/== "(\w+)"/g)].map(m=>m[1]));
  const pattern=/format ! \( "(\w+\{idx\})" \)/.exec(helper(sig[1]))?.[1];
  if (!allowed.size || !pattern || !template.join(" ").includes("# "+vis+" trait # "+path+" { # ( # "+head+" ) * }")) return;
  return (args:string[],impl:string[])=>{
    const v=visibility(args,0);
    if (args[v.end]!=="trait" || !args[v.end+1] || impl[0]!=="impl") return;
    let p=1;
    if (impl[p]==="<") {
      const stop=boundary(impl,p+1,[">"]);
      if (stop<0 || stop===impl.length) return;
      p=stop+1;
    }
    const where=boundary(impl,p,["where","{","for"]);
    if (where<=p || impl[where]==="for") return;
    const brace=boundary(impl,where,["{"]);
    if (brace<0 || impl[brace]!=="{" || groupEnd(impl,brace)!==impl.length) return;
    const contents=impl.slice(brace+1,-1);
    const mapped=headers(contents,allowed,pattern);
    if (!mapped) return;
    const env=new Map<string,string[]>([[vis,args.slice(0,v.end)],[path,args.slice(v.end+1)],
      [attrs,[]],[gen,impl.slice(1,p)],[ty,impl.slice(p,where)],[wc,impl.slice(where,brace)],
      [items,contents],[head,mapped]]);
    for (let i=0;i<template.length;i++) if (template[i]==="#" && !["(","["].includes(template[i+1]) && !env.has(template[i+1])) return;
    return interpolate(template,env);
  };
}
