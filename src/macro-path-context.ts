import {expandImports,importRules} from "./macro-imports";
import {tokenPathContext} from "./path-context";
import {configure,groupEnd,rustTokens} from "./rust";

// Preserve the selected token through arm selection, substitutions and
// repetition. A template can yield zero, one or many distinct call sites.
export function macroPathContexts(source:string,offset:number,flags:ReadonlySet<string>) {
  const offsets:number[]=[],raw=rustTokens(source,false,offsets);
  const index=offsets.indexOf(offset),first=raw[index];
  if (index<0 || first!=="<" && !/^\p{ID_Start}\p{ID_Continue}*$/u.test(first) || raw[index-1]==="::") return [];
  let start=-1;
  for (let i=0;i<index;i++) {
    if (raw[i]!=="macro_rules" || raw[i+1]!=="!" || !["(","[","{"].includes(raw[i+3])) continue;
    const end=groupEnd(raw,i+3);
    if (index>i+3 && index<end) { start=i; break; }
    i=end-1;
  }
  if (start<0) return [];
  const macro=raw[start+2],marker="\0template",calls=new Map<string,number>();
  raw[index]=marker;
  for (let i=groupEnd(raw,start+3);i<raw.length;i++) {
    if (raw[i]!==macro || raw[i-1]==="::" || raw[i+1]!=="!" || !["(","[","{"].includes(raw[i+2])) continue;
    const key="\0call"+offsets[i];
    calls.set(key,offsets[i]);
    raw[i]=key;
  }
  const tokens=configure(raw,flags,true,true),target=tokens.indexOf(marker);
  if (target<0) return [];
  const results:{macro:string;callOffset:number;occurrence:number;context:ReturnType<typeof tokenPathContext>}[]=[];
  // Textual macro bindings start at their declaration and end at the
  // enclosing delimiter. Do not enter another macro's unexpanded input.
  const stack:boolean[]=[];
  let active=false,rules:ReturnType<typeof importRules>=[];
  for (let i=0;i<tokens.length;i++) {
    if (tokens[i]==="macro_rules" && tokens[i+1]==="!" && ["(","[","{"].includes(tokens[i+3])) {
      const end=groupEnd(tokens,i+3);
      if (tokens[i+2]===macro) {
        active=i+3<target && target<end;
        if (active) rules=importRules(tokens.slice(i+4,end-1),true);
      }
      i=end-1;
      continue;
    }
    if (tokens[i+1]==="!" && ["(","[","{"].includes(tokens[i+2])) {
      const end=groupEnd(tokens,i+2),callOffset=calls.get(tokens[i]);
      if (active && callOffset!==undefined) {
        const args=tokens.slice(i+3,end-1).map(t=>calls.has(t) ? macro : t);
        const output=expandImports(rules,args);
        if (output?.includes(marker)) {
          const body=configure(output,flags,true,true);
          const expanded=tokens.slice(0,i).concat(body,tokens.slice(end)).map(t=>calls.has(t) ? macro : t);
          const positions:number[]=[];
          for (let j=0;j<body.length;j++) if (body[j]===marker) {
            positions.push(i+j);
            expanded[i+j]=first;
          }
          for (const [occurrence,at] of positions.entries())
            results.push({macro,callOffset,occurrence,context:tokenPathContext(expanded,at)});
        }
      }
      i=end-1;
      continue;
    }
    if (["(","[","{"].includes(tokens[i])) stack.push(active);
    if ([")","]","}"].includes(tokens[i])) active=stack.pop() ?? false;
  }
  return results;
}
