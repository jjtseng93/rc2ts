import {turbofish} from "./associated-functions";
import {configuredMembers,enumBody,groupEnd} from "./rust";

// synstructure emits MacroResult::into_stream(handler(structure)).
// Read the actual expanded registration, including renamed macros.
export function deriveHandler(t:string[]) {
  for (let i=0;i<t.length;i++) {
    if (t[i]!=="into_stream" || t[i-1]!=="::" || t[i-2]!=="MacroResult" || t[i+1]!=="(") continue;
    let j=i+2;
    const path=[t[j++]];
    while (t[j]==="::") { j++; path.push(t[j++]); }
    if (t[j]==="(" && t[j+2]===")" && t[j+3]===")" && path.every(id=>/^\w+$/.test(id))) return path;
  }
}

function countFields(t:string[],open:number,flags:ReadonlySet<string>) {
  const fields=configuredMembers(t,open+1,groupEnd(t,open)-1,flags,true);
  let count=0,depth=0;
  for (let i=0;i<fields.length;i++) {
    if (!depth && (!i || fields[i-1]===",")) count++;
    if (["[","(","{"].includes(fields[i])) i=groupEnd(fields,i)-1;
    else if (fields[i]==="<") depth++;
    else if (fields[i]===">" && depth) depth--;
  }
  return count;
}

// A struct is a single variant in synstructure, including a tuple struct.
export function deriveShape(t:string[],start:number,flags:ReadonlySet<string>) {
  if (t[start]==="struct") {
    let i=start+2;
    if (t[i]==="<") {
      const args=turbofish(t,i);
      if (!args) return;
      i=args.next;
    }
    if (t[i]!=="(") i=enumBody(t,start);
    return {variants:1,fields:i<0 ? 0 : countFields(t,i,flags)};
  }
  const open=enumBody(t,start);
  if (open<0) return;
  let variants=0,fields=0;
  for (let i=open+1;t[i]!=="}";) {
    if (t[i]==="#") { i=groupEnd(t,i+1); continue; }
    variants++;
    i++;
    if (t[i]==="(" || t[i]==="{") fields+=countFields(t,i,flags);
    while (i<t.length && t[i]!=="," && t[i]!=="}") i=["(","[","{"].includes(t[i]) ? groupEnd(t,i) : i+1;
    if (i>=t.length) return;
    if (t[i]===",") i++;
  }
  return {variants,fields};
}

// Recognize an absolute trait call whose interpolations affect only
// generic arguments. Do not resolve paths with substituted module names.
export function deriveQuote(t:string[],pos:number) {
  if (t[pos-1]!=="::" || t[pos-2]!=="{" || t[pos-3]!=="!" || t[pos-4]!=="quote") return;
  const path=["",t[pos]];
  let i=pos+1;
  while (t[i]==="::" && /^\w+$/.test(t[i+1])) { path.push(t[i+1]); i+=2; }
  if (path.length<3 || t[i]!=="::") return;
  const next=turbofish(t,i+1)?.next;
  if (!next || t[next]!=="::" || !/^\w+$/.test(t[next+1]) || t[next+2]!=="(" || t[next+3]!=="#") return;
  path.push(t[next+1]);
  const value=t[next+4];
  const functions:{name:string;param:string;open:number;end:number}[]=[];
  for (let j=0;j<t.length;j++) {
    if (t[j]!=="fn" || t[j+2]!=="(") continue;
    const param=t[j+3]==="mut" ? t[j+4] : t[j+3];
    const open=t.indexOf("{",groupEnd(t,j+2));
    if (open<0) continue;
    const end=groupEnd(t,open)-1;
    functions.push({name:t[j+1],param,open,end});
    j=end;
  }
  const body=functions.find(f=>f.open<pos && f.end>pos);
  if (!body) return;
  const mode=fieldIteration(t,body.open,body.param,pos,value);
  if (!mode) return;
  const handlers=new Set([body.name]);
  // A derive handler can forward its structure to a shared body.
  for (const {name,param,open,end} of functions) {
    for (let k=open+1;k<end;k++) {
      if (t[k]===body.name && t[k+1]==="(" && t[k+2]===param && groupEnd(t,k+1)===end)
        handlers.add(name);
    }
  }
  return {path,handlers,mode};
}

// Track the binding of the variant and then the field through nested
// closures. Only consider groups enclosing the selected quote invocation.
function fieldIteration(t:string[],open:number,structure:string,pos:number,value:string) {
  let variants=false,binding="",branch:"single"|"multiple"|undefined;
  for (let i=open+1;i<pos;i++) {
    if (t[i]!=="{") continue;
    const end=groupEnd(t,i);
    if (end<=pos) { i=end-1; continue; }
    const suffix=(...words:string[])=>words.every((w,n)=>t[i-words.length+n]===w);
    if (suffix("match",structure,".","variants","(",")")) variants=true;
    if (variants && suffix("[",t[i-3],"]","=>")) {
      branch="single";
      binding=t[i-3];
    }
    if (variants && suffix("_","=>")) branch="multiple";
    const bar=t[i-2]==="->" ? i-3 : i-1;
    if (t[bar]!=="|" || t[bar-2]!=="|" || t[bar-3]!=="(") continue;
    const name=t[bar-1],method=t[bar-4];
    if (t[bar-5]!=="." || !name) continue;
    if (t[bar-6]===structure) {
      if (method==="each" && value===name) return "all";
      if (method==="each_variant" && branch==="multiple") binding=name;
    }
    if (binding && suffix(binding,".","bindings","(",")",".","iter","(",")",".","map","(","|",name,"|")) {
      const bind=["let",value,"=","&",name,".","binding",";"];
      if (bind.every((w,n)=>t[i+1+n]===w)) return branch;
    }
  }
}

// A method in the final bound_impl/gen_impl quote is emitted once per
// derived type, including unit structs. Do not count helper or field quotes.
export function deriveImplQuote(t:string[],pos:number) {
  for (let i=0;i<pos;i++) {
    if (t[i]!=="fn" || t[i+2]!=="(") continue;
    const arg=t[i+3]==="mut" ? i+4 : i+3;
    if (t.slice(arg+1,arg+5).join(" ")!==": synstructure :: Structure") continue;
    const body=t.indexOf("{",groupEnd(t,i+2));
    if (body<0 || body>=pos) continue;
    const end=groupEnd(t,body)-1;
    if (end<=pos) { i=end; continue; }
    for (let j=body+1;j<pos;j++) {
      if (t[j]===t[arg] && t[j+1]==="." && ["bound_impl","gen_impl"].includes(t[j+2]) &&
          t[j+3]==="(" && groupEnd(t,j+3)===end) {
        const start=j+4;
        let q=start;
        if (t[j+2]==="bound_impl") {
          if (t[start]!=="quote" || t[start+1]!=="!" || !["(","{","["].includes(t[start+2])) return;
          const separator=groupEnd(t,start+2);
          if (t[separator]!==",") return;
          q=separator+1;
        }
        if (t[q]!=="quote" || t[q+1]!=="!" || t[q+2]!=="{" || q+2>=pos || groupEnd(t,q+2)<=pos) return;
        for (let k=q+3;k<pos;k++) {
          if (t[k]==="#" && t[k+1]==="(" && groupEnd(t,k+1)>pos) return;
          if (t[k]==="!" && ["(","{","["].includes(t[k+1]) && groupEnd(t,k+1)>pos) return;
        }
        return t[i+1];
      }
      if (["(","{","["].includes(t[j])) j=groupEnd(t,j)-1;
    }
    return;
  }
}
