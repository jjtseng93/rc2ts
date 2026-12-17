import {groupEnd} from "./rust";

type Constructor={path:string[];value?:string[]};

// Read only a complete variant expression. A method chain after the
// constructor can change its type, so do not use just the prefix.
export function variantExpression(t:string[]):Constructor|undefined {
  while (["{","("].includes(t[0]) && groupEnd(t,0)===t.length) t=t.slice(1,-1);
  let i=1;
  const path=[t[0]];
  while (t[i]==="::") { path.push(t[i+1]); i+=2; }
  if (!path.every(id=>id && /^[A-Za-z_]\w*$/.test(id))) return;
  if (i===t.length) return {path};
  if (t[i]!=="(" || groupEnd(t,i)!==t.length) return;
  const value=t.slice(i+1,-1);
  if (value.at(-1)===",") value.pop();
  return {path,value};
}

function returns(t:string[]):string[][]|undefined {
  while (t[0]==="{" && groupEnd(t,0)===t.length) t=t.slice(1,-1);
  if (t[0]!=="match") return [t];
  let i=1;
  while (i<t.length && t[i]!=="{") i=["(","["].includes(t[i]) ? groupEnd(t,i) : i+1;
  if (i===t.length || groupEnd(t,i)!==t.length) return;
  const arms:string[][]=[];
  for (i++;i<t.length-1;) {
    while (i<t.length-1 && t[i]!=="=>") i=["(","[","{"].includes(t[i]) ? groupEnd(t,i) : i+1;
    if (t[i++]!=="=>") return;
    const start=i;
    if (t[i]==="{") i=groupEnd(t,i);
    else while (i<t.length-1 && t[i]!==",") i=["(","[","{"].includes(t[i]) ? groupEnd(t,i) : i+1;
    arms.push(t.slice(start,i));
    if (t[i]===",") i++;
  }
  return arms.length ? arms : undefined;
}

// The callback receives the preceding map's output. Do not propagate
// this through adapters that wrap, borrow or otherwise change the item.
export function mappedValues(t:string[],at:number) {
  if (t[at-1]!=="(" || !["map","flat_map","filter_map","and_then"].includes(t[at-2]) ||
      t[at-3]!=="." || t[at-4]!==")") return;
  let last=at;
  while (t[last+1]==="::" && /^\w+$/.test(t[last+2])) last+=2;
  if (t[last+1]!==")" && !(t[last+1]==="," && t[last+2]===")")) return;
  let open=at-4,depth=1;
  while (open>0 && depth) {
    open--;
    if (t[open]===")") depth++;
    if (t[open]==="(") depth--;
  }
  if (depth || t[open-2]!=="." || t[open-1]!=="map") return;
  let start=open+1;
  if (t[start]==="move") start++;
  if (t[start]!=="|") return;
  const end=t.indexOf("|",start+1);
  if (end<0 || end>=at-4) return;
  return returns(t.slice(end+1,at-4));
}
