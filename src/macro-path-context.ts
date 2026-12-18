import {expandImports,importRules,type Rule} from "./macro-imports";
import {enclosingInvocation,associatedBinding,pathIdentifier,leadingSeparator,definingMacroCall,importKeyword,tokenImportContext,macroTemplateAt,qualifiedMember,tokenPathContext} from "./path-context";
import {identifierName,identifierToken,configure,groupEnd,itemEnd,rustTokens} from "./rust";

// A token emitted inside another invocation can be a pattern whose
// variants only become visible in the inner macro's expansion.
function expandedPath(t:string[],at:number,includeInvocation=false) {
  const original=tokenPathContext(t,at,includeInvocation);
  if(original?.attribute || original?.macroCall || original?.typePosition) return original;
  const argument=enclosingInvocation(t,at);
  return argument ? {...argument.call,argumentIndex:argument.index,original} : original;
}

export type MacroContext=ReturnType<typeof expandedPath> | ReturnType<typeof tokenImportContext>;
type Binding={name:string;rules:Rule[];previous?:Binding};

// An outer item macro can hand a block to another macro which supplies
// its impl and method parameters. Only trust the binding at the actual
// call and verify that marking a path did not change the selected output.
function replayBlocks(output:string[],binding:Binding|undefined,first:string,marker:string) {
  if (!binding || !pathIdentifier(first)) return output;
  const result:string[]=[];
  for (let i=0;i<output.length;) {
    const end=itemEnd(output,i);
    if (end<=i) return output;
    const item=output.slice(i,end);
    i=end;
    if (item[0]==="macro_rules" || item[0]==="macro") return output;
    if (item[1]==="!" && ["(","[","{"].includes(item[2]) && item.includes(marker)) {
      let helper:Binding|undefined=binding;
      while (helper && helper.name!==item[0]) helper=helper.previous;
      if (helper?.rules.some(rule=>rule.pattern.includes("block"))) {
        const args=item.slice(3,groupEnd(item,2)-1);
        const actual=expandImports(helper.rules,args.map(t=>t===marker ? first : t));
        const marked=expandImports(helper.rules,args);
        if (actual && marked && actual.length===marked.length &&
            marked.every((t,k)=>(t===marker ? first : t)===actual[k])) {
          for (const token of marked) result.push(token);
          continue;
        }
      }
    }
    for (const token of item) result.push(token);
  }
  return result;
}

// A metavariable can become either the prefix or the leaf. Decide after
// substitution so a multi-segment capture keeps its actual module path.
function expandedImport(t:string[],at:number) {
  if (t[at]==="::") at++;
  return tokenImportContext(t,at,t[at+1]==="::");
}

// Preserve the selected token through arm selection, substitutions and
// repetition. A template can yield zero, one or many distinct call sites.
function markedMacro(source:string,offset:number) {
  const offsets:number[]=[],raw=rustTokens(source,false,offsets);
  let index=offsets.indexOf(offset);
  if (raw[index]==="::") index++;
  const first=raw[index];
  if (!first) return;
  const absolute=raw[index-1]==="::" && leadingSeparator(raw,index-1);
  const directive=importKeyword(raw,index)!==undefined;
  const forwarded=definingMacroCall(raw,index);
  const start=macroTemplateAt(raw,index);
  if (start===undefined) return;
  const derivePath=first==="$" && raw[index+1]==="crate" && raw[start]==="macro_rules" && raw.slice(start+4,index).includes("derive");
  const variable=first==="$" && (directive || forwarded || derivePath || associatedBinding(raw,index));
  if (directive) {
    if (!variable && first!=="*" && !identifierToken(first)) return;
  } else if (raw[index-1]==="::" && !absolute || !variable && first!=="<" && !pathIdentifier(first)) return;
  const named=raw[start]==="macro";
  const macro=identifierName(raw[start+(named ? 1 : 2)]),marker="\0template",calls=new Map<string,number>();
  const definingCrate=derivePath || forwarded || qualifiedMember(raw,index)?.trait[0]==="$crate";
  if (variable) {
    raw.splice(index,0,marker);
    offsets.splice(index,0,offset);
  } else raw[index]=marker;
  return {named,macro,marker,raw,offsets,start,first,calls,absolute,definingCrate,directive,forwarded,contextAt:directive ? expandedImport : expandedPath};
}

// Keep angle brackets balanced while cfg removes fields. The marker
// travels with the bracket and is restored by the positioned lookup.
function configureMarked(output:string[],flags:ReadonlySet<string>,first:string,marker:string) {
  const input:string[]=[];
  if (first==="<") for (const t of output) {
    if (t===marker) input.push("<");
    input.push(t);
  }
  const body=configure(first==="<" ? input : output,flags,true,true);
  const tokens:string[]=[],positions:number[]=[];
  for (const t of body) {
    if (t!==marker) tokens.push(t);
    else if (first==="<") positions.push(tokens.length-1);
    else {
      positions.push(tokens.length);
      // A metavariable expands immediately after its marker.
      if (first!=="$") tokens.push(first);
    }
  }
  return {tokens,positions};
}

export function macroPathContexts(source:string,offset:number,flags:ReadonlySet<string>,includeInvocation=false) {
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
  const results:{macro:string;callOffset:number;occurrence:number;context:MacroContext}[]=[];
  // Textual macro bindings start at their declaration and end at the
  // enclosing delimiter. Do not enter another macro's unexpanded input.
  const stack:{active:boolean;binding?:Binding}[]=[];
  let binding:Binding|undefined;
  let active=false,rules:ReturnType<typeof importRules>=[];
  for (let i=0;i<tokens.length;i++) {
    if (tokens[i]==="macro_rules" && tokens[i+1]==="!" && ["(","[","{"].includes(tokens[i+3])) {
      const end=groupEnd(tokens,i+3);
      const body=tokens.slice(i+4,end-1);
      binding={name:tokens[i+2],rules:body.includes("block") ? importRules(body,true) : [],previous:binding};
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
          const {tokens:body,positions}=configureMarked(replayBlocks(output,binding,first,marker),flags,first,marker);
          const expanded=tokens.slice(0,i).concat(body,tokens.slice(end)).map(t=>calls.has(t) ? macro : t);
          for (const [occurrence,at] of positions.entries())
            results.push({macro,callOffset,occurrence,context:marked.contextAt(expanded,i+at,includeInvocation)});
        }
      }
      i=end-1;
      continue;
    }
    if (["(","[","{"].includes(tokens[i])) stack.push({active,binding});
    if ([")","]","}"].includes(tokens[i])) ({active,binding}=stack.pop() ?? {active:false});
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
export function callbackTemplate(source:string,offset:number,flags:ReadonlySet<string>,includeInvocation=false) {
  const marked=markedMacro(source,offset);
  if (!marked) return;
  const {macro,marker,raw,first}=marked;
  const active=configure(raw,flags,true,true),pos=active.indexOf(marker);
  for (let i=0;i<pos;i++) {
    if (marked.named ? active[i]!=="macro" || active[i+1]!==macro :
        active[i]!=="macro_rules" || active[i+1]!=="!" || active[i+2]!==macro) continue;
    const body=marked.named ? [] : active.slice(i+4,groupEnd(active,i+3)-1);
    const derives=body.includes("derive") ? importRules(body,true,true) : [];
    const derive=derives.some(rule=>rule.expansion.includes(marker));
    const rules=derive ? derives : marked.named ? namedRules(active,i+2) : importRules(body,true);
    if (!rules.some(rule=>rule.expansion.includes(marker))) continue;
    return {macro,derive,named:marked.named,absolute:marked.absolute,directive:marked.directive,forwarded:marked.forwarded,definingCrate:marked.definingCrate,replay(args:string[],origin:string,expected:string[],cfg:ReadonlySet<string>,binding?:Binding) {
      const output=expandImports(rules,args,origin);
      if (!output) return [];
      const original=first==="$" ? output.filter(t=>t!==marker) : output;
      if (original.length!==expected.length ||
          original.some((t,j)=>(t===marker ? first : t)!==expected[j])) return [];
      const {tokens,positions}=configureMarked(replayBlocks(output,binding,first,marker),cfg,first,marker);
      const contexts:MacroContext[]=[];
      // Generated query lists contain hundreds of independent modules.
      // Bound each lookup to its enclosing item to avoid quadratic scans.
      for (let start=0,k=0;start<tokens.length && k<positions.length;) {
        const end=itemEnd(tokens,start);
        if (end<=start) break;
        if (positions[k]<end) {
          const item=tokens.slice(start,end);
          while (positions[k]<end) contexts.push(marked.contextAt(item,positions[k++]-start,includeInvocation));
        }
        start=end;
      }
      return contexts;
    }};
  }
}
