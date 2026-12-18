import {groupEnd,identifierToken} from "./rust";

const open=(s:string)=>s==="(" || s==="[" || s==="{";
function at(t:string[],i:number,...parts:string[]) {
  return parts.every((p,k)=>t[i+k]===p);
}

// Only inspect statements in this scope. In particular a quoted 'let' or
// 'return' belongs to the generated program, not the procedure emitting it.
function* surface(t:string[],start=0) {
  for(let i=start;i<t.length;i=open(t[i]) ? groupEnd(t,i) : i+1) yield i;
}

// Require a whole tail expression. A call at the end of a larger
// expression (for example, a comparison) is not itself the return value.
function statement(t:string[],i:number) {
  return i===0 || t[i-1]===";" || t[i-1]==="}";
}

function interpolates(t:string[],i:number,name:string) {
  if(!["quote","quote_spanned"].includes(t[i]) || t[i+1]!=="!" || !open(t[i+2])) return;
  const end=groupEnd(t,i+2);
  let first=i+3;
  if(t[i]==="quote_spanned") {
    const arrow=t.indexOf("=>",first);
    if(arrow<0 || arrow>=end) return;
    first=arrow+1;
  }
  for(let j=first;j<end-1;j++) {
    if(at(t,j,"#",name)) return end;
    // Repetition may emit zero copies.
    if(at(t,j,"#","(")) j=groupEnd(t,j+1)-1;
  }
}

function matchOutput(t:string[],i:number,name:string) {
  if(t[i+1]!=="(") return;
  const block=groupEnd(t,i+1);
  if(t[block]!=="{" || groupEnd(t,block)!==t.length) return;
  let count=0;
  for(let j=block+1;j<t.length-1;) {
    if(t[j]!=="(") return;
    const arrow=groupEnd(t,j);
    if(t.slice(j,arrow).includes(name) || t[arrow]!=="=>") return;
    const end=interpolates(t,arrow+1,name);
    if(!end || end<t.length-1 && t[end]!==",") return;
    j=end+Number(t[end]===",");
    count++;
  }
  return count || undefined;
}

// Follow a local token stream through quote interpolation, or through
// syn's delimiter.surround(&mut stream, |out| value.to_tokens(out)).
function bindingOutput(t:string[],start:number,name:string):string[]|undefined {
  for(const i of surface(t,start)) {
    if(t[i]===name) return statement(t,i) && i===t.length-1 ? ["local"] : undefined;
    if(statement(t,i) && t[i]==="match") {
      const count=matchOutput(t,i,name);
      if(count) return ["match:"+count];
    }
    if(statement(t,i) && t[i]==="let" && identifierToken(t[i+1]) && t[i+2]==="=") {
      const end=interpolates(t,i+3,name);
      if(end && t[end]===";") {
        const next=bindingOutput(t,end+1,t[i+1]);
        return next && ["quote",...next];
      }
    }
    if(!statement(t,i) || !at(t,i,"let","mut",t.at(-1)!,"=","quote","!") || !open(t[i+6])) continue;
    const stream=t[i+2];
    if(stream===name) return;
    for(const j of surface(t,groupEnd(t,i+6))) {
      if(t[j]===stream || t[j]===name) return;
      if(!statement(t,j-1) || !identifierToken(t[j-1]) || !at(t,j,".","surround","(","&","mut",stream,",","|") || !at(t,j+9,"|","{")) continue;
      const end=groupEnd(t,j+10);
      if(end+3!==t.length || !at(t,end,")",";",stream)) continue;
      const out=t[j+8];
      if(out===name || !identifierToken(out)) return;
      for(const k of surface(t,j+11)) {
        if(k>=end-1) break;
        if(at(t,k,out,".","append_all","(") && identifierToken(t[k+4]) && at(t,k+5,")",";")) continue;
        if(t[k]===name || t[k]===out)
          return (k===j+11 || statement(t,k)) && k+8===end && at(t,k,name,".","to_tokens","(",out,")",";") ? ["surround"] : undefined;
      }
    }
  }
}

// Trace the ordinary successful tail. This does not evaluate early errors
// or prove that a Rust input parses successfully.
export function quoteOutput(t:string[],quote:number) {
  const end=groupEnd(t,quote+2);
  for(const i of surface(t)) {
    if(!statement(t,i)) continue;
    if(i===quote && end===t.length) return ["tail"];
    if(!at(t,i,"let",t[i+1],"=","(","||","{") || groupEnd(t,i+5)!==end+1 ||
       !at(t,end,"}",")","(",")",";")) continue;
    for(const j of surface(t,i+6)) {
      if(j>quote) break;
      if(j===quote && statement(t,j)) {
        const next=bindingOutput(t,end+5,t[i+1]);
        return next && ["closure",...next];
      }
    }
  }
}

export function callOutput(t:string[],call:number) {
  const start=t[call-1]==="::" ? call-2 : call;
  let end=groupEnd(t,call+1);
  if(at(t,end,".","into","(",")")) end+=4;
  for(const i of surface(t)) {
    if(at(t,i,".","unwrap_or_else","(","|") && t[i+5]==="|" && i+6===start && end+1===t.length && t[end]===")") return ["fallback"];
    if(!statement(t,i)) continue;
    if(i===start && end===t.length) return ["tail"];
    if(i===start-2 && at(t,i,"Ok","(") && t[end]===")" && end+1===t.length) return ["Ok"];
    if(i===start-3 && at(t,i,"let",t[i+1],"=") && t[end]===";") return bindingOutput(t,end+1,t[i+1]);
    if(i===start && at(t,end,".","unwrap_or_else","(","|") && t[end+5]==="|" && groupEnd(t,end+2)===t.length)
      return ["success"];
  }
}
