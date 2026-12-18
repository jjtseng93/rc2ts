import {expandImports,importRules} from "./macro-imports";
import {qualifiedMember,tokenPathContext} from "./path-context";
import {configure,groupEnd,itemEnd,rustTokens} from "./rust";

// Preserve the selected token through arm selection, substitutions and
// repetition. A template can yield zero, one or many distinct call sites.
function markedMacro(source:string,offset:number) {
  const offsets:number[]=[],raw=rustTokens(source,false,offsets);
  const index=offsets.indexOf(offset),first=raw[index];
  if (index<0 || first!=="<" && !/^\p{ID_Start}\p{ID_Continue}*$/u.test(first) || raw[index-1]==="::") return;
  let start=-1;
  for (let i=0;i<index;i++) {
    if (raw[i]==="macro" && ["(","{"].includes(raw[i+2])) {
      const body=raw[i+2]==="(" ? groupEnd(raw,i+2) : i+2;
      if (raw[body]!=="{") continue;
      const end=groupEnd(raw,body);
      if (index>body && index<end) { start=i; break; }
      i=end-1;
      continue;
    }
    if (raw[i]!=="macro_rules" || raw[i+1]!=="!" || !["(","[","{"].includes(raw[i+3])) continue;
    const end=groupEnd(raw,i+3);
    if (index>i+3 && index<end) { start=i; break; }
    i=end-1;
  }
  if (start<0) return;
  const named=raw[start]==="macro";
  const macro=raw[start+(named ? 1 : 2)],marker="\0template",calls=new Map<string,number>();
  const definingCrate=qualifiedMember(raw,index)?.trait[0]==="$crate";
  raw[index]=marker;
  return {named,macro,marker,raw,offsets,start,first,calls,definingCrate};
}

// Keep angle brackets balanced while cfg removes fields. The marker
// travels with the bracket and is restored by the positioned lookup.
function configureMarked(output:string[],flags:ReadonlySet<string>,first:string,marker:string) {
  if (first!=="<") return configure(output,flags,true,true);
  const tokens:string[]=[];
  for (const t of output) {
    if (t===marker) tokens.push("<");
    tokens.push(t);
  }
  const body=configure(tokens,flags,true,true);
  return body.filter((t,i)=>t!=="<" || body[i+1]!==marker);
}

export function macroPathContexts(source:string,offset:number,flags:ReadonlySet<string>) {
  const marked=markedMacro(source,offset);
  if (!marked || marked.named) return [];
  const {macro,marker,raw,offsets,start,first,calls}=marked;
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
          const body=configureMarked(output,flags,first,marker);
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

export function namedRules(tokens:string[],open:number) {
  if (tokens[open]==="{") return importRules(tokens.slice(open+1,groupEnd(tokens,open)-1));
  if (tokens[open]!=="(") return [];
  const after=groupEnd(tokens,open);
  if (tokens[after]!=="{") return [];
  return [{pattern:tokens.slice(open+1,after-1),expansion:tokens.slice(after+1,groupEnd(tokens,after)-1)}];
}

// The callback can be invoked in another module by a generated producer.
// Replay only the active definition and verify its complete token stream.
export function callbackTemplate(source:string,offset:number,flags:ReadonlySet<string>) {
  const marked=markedMacro(source,offset);
  if (!marked) return;
  const {macro,marker,raw,first}=marked;
  const active=configure(raw,flags,true,true),pos=active.indexOf(marker);
  for (let i=0;i<pos;i++) {
    if (marked.named ? active[i]!=="macro" || active[i+1]!==macro :
        active[i]!=="macro_rules" || active[i+1]!=="!" || active[i+2]!==macro) continue;
    const rules=marked.named ? namedRules(active,i+2) : importRules(active.slice(i+4,groupEnd(active,i+3)-1),true);
    if (!rules.some(rule=>rule.expansion.includes(marker))) continue;
    return {macro,named:marked.named,definingCrate:marked.definingCrate,replay(args:string[],origin:string,expected:string[],cfg:ReadonlySet<string>) {
      const output=expandImports(rules,args,origin);
      if (!output || output.length!==expected.length ||
          output.some((t,j)=>(t===marker ? first : t)!==expected[j])) return [];
      const tokens=configureMarked(output,cfg,first,marker);
      const contexts:ReturnType<typeof tokenPathContext>[]=[];
      // Generated query lists contain hundreds of independent modules.
      // Bound each lookup to its enclosing item to avoid quadratic scans.
      for (let start=0;start<tokens.length;) {
        const end=itemEnd(tokens,start);
        if (end<=start) break;
        const item=tokens.slice(start,end);
        const indices:number[]=[];
        for (let j=0;j<item.length;j++) if (item[j]===marker) {
          indices.push(j);
          item[j]=first;
        }
        for (const j of indices) contexts.push(tokenPathContext(item,j));
        start=end;
      }
      return contexts;
    }};
  }
}
