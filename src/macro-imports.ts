import {leadingSeparator} from "./path-context";
import {turbofish} from "./associated-functions";
import { identifierName, identifierToken, configure, expressionEnd, groupEnd, itemEnd } from "./rust";
import { readDirective, visibility, type Directives, type Use } from "./use";

// The import pass only needs macro_rules arms that emit module declarations
// or use trees. Match token trees, never text inside literals or comments.
// An empty visibility is a scalar capture, distinct from zero repetitions.
type Captures = Map<string, string[] | {rows:Captures[]}>;
export type Rule = {pattern: string[]; expansion: string[]};
const opener = (s: string) => ["(","[","{"].includes(s);
const repeats = (s: string) => ["*","+","?"].includes(s);

const recursiveMarker="\0recursive:";
type ModuleContext={modules?:string[];blockModule?:string[]};
export type RuleUse=Use & ModuleContext & {ordinary?:boolean};

// Read a literal definition-relative helper path without substituting
// captures. A metavariable anywhere in the path requires a concrete call.
export function definingHelper(t:string[],i:number,origin:string) {
  if(t[i]!=="$" || t[i+1]!=="crate" || t[i+2]!=="::") return;
  const path=[origin];
  let j=i+3;
  while(identifierToken(t[j])) {
    path.push(identifierName(t[j++]));
    if(t[j]!=="::") break;
    j++;
  }
  if(path.length>1 && t[j]==="!" && opener(t[j+1])) return {path,bang:j};
}

// Inventory potential imports in a rule without inventing values for
// metavariables. Never inspect tokens consumed by a different macro.
export function definingCrateImports(rule:Rule,origin:string,flags:ReadonlySet<string>,expanded=false,original?:string,
  recursive?:{body:string[];tokens:string[]}) {
  const modules:{name:string;end:number;depth:number;body?:string[]}[]=[];
  const uses:RuleUse[]=[],helpers:string[][]=[];
  const calls:(ModuleContext & {origin:string;name:string;args:string[];bang:number;recursive?:number;path?:string[];frames:Use[][]})[]=[];
  // Hold references to live block frames. A later use is visible to
  // earlier statements in this block, but not in a sibling block.
  const blocks:Use[][]=[[]];
  const context=()=>modules.length ? {modules:modules.map(m=>m.name),blockModule:modules[0].body} : {};
  // The module itself owns its item imports. Only blocks inside the
  // innermost module can add lexical aliases to these bindings.
  const frames=()=>blocks.slice(0,modules.length ? blocks.length-modules.at(-1)!.depth-1 : blocks.length);
  const useFrames=new Map<RuleUse,Use[][]>();
  const input=recursive?.tokens ?? rule.expansion;
  const tokens=expanded ? configure(input,flags,true,true) : input;
  const restore=(t:string)=>recursive && t.startsWith(recursiveMarker) ? recursive.body[Number(t.slice(recursiveMarker.length))] : t;
  const site=(token:string)=>token==="$crate" ? "crate" : token?.startsWith("$crate:") ? token : undefined;
  let attrs:number|undefined;
  for(let i=0;i<tokens.length;) {
    while(modules.length && modules.at(-1)!.end<=i) modules.pop();
    if(expanded && tokens[i]==="{") blocks.unshift([]);
    if(expanded && tokens[i]==="}") blocks.shift();
    if(expanded && tokens[i]==="mod" && identifierToken(tokens[i+1]) && tokens[i+2]==="{") {
      const end=groupEnd(tokens,i+2);
      // A function body or const initializer may own a module even
      // when the expansion emits several top-level items.
      const block=!modules.length && blocks.length>1;
      const body=block ? tokens.slice(i+3,end-1).map(t=>t==="$crate" ? "crate" : restore(t)) : undefined;
      modules.push({name:identifierName(tokens[i+1]),end,body,depth:blocks.length});
    }
    if(tokens[i]==="#" && tokens[i+1]==="[") {
      attrs ??= i;
      i=groupEnd(tokens,i+1);
      continue;
    }
    if(!expanded && tokens[i]==="$") {
      const helper=definingHelper(tokens,i,origin);
      if(helper) {
        const end=groupEnd(tokens,helper.bang+1);
        // Before substitution the root is two tokens ($ and crate).
        // Configure a normal crate path so cfg can recognize the call.
        if(attrs===undefined || configure([...tokens.slice(attrs,i),...tokens.slice(i+1,end)],flags,true,true).length)
          helpers.push(helper.path);
        i=end;
        attrs=undefined;
        continue;
      }
    }
    const start=tokens[i]==="pub" ? visibility(tokens,i).end : i;
    if(tokens[start]==="use" && tokens[start+1]!=="<" &&
        (expanded || tokens[start+1]==="{" || tokens[start+1]==="$" && tokens[start+2]==="crate")) {
      const end=itemEnd(tokens,start);
      // Preserve hygiene per leaf, including mixed groups such as
      // use { $crate::Item, crate::Local, ::external::Other }.
      const local="$crate:";
      const statement=tokens.slice(attrs ?? i,start+1);
      for(let j=start+1;j<end;j++) {
        if(!expanded && tokens[j]==="$" && tokens[j+1]==="crate") {
          statement.push(origin==="crate" ? local : origin);
          j++;
        } else if(tokens[j]==="$crate") statement.push(local);
        else statement.push(tokens[j]===argumentMarker && original ? original : tokens[j]);
      }
      if(!statement.includes("$") && tokens[end-1]===";") {
        const configured=configure(statement,flags,true);
        const entries:Directives={uses:[],modules:[]};
        if(configured.length) readDirective(configured,0,entries);
        for(const item of entries.uses) {
          const root=site(item.path[0]);
          if(!expanded && !root) continue;
          if(root===local) item.path[0]="crate";
          const use={...item,ordinary:!root,...context()};
          if(expanded && (!modules.length || blocks.length>modules.at(-1)!.depth+1)) {
            blocks[0].push(use);
            useFrames.set(use,frames());
          }
          uses.push(use);
        }
      }
      i=end;
      attrs=undefined;
      continue;
    }
    attrs=undefined;
    if(tokens[i]==="macro" && identifierToken(tokens[i+1]) && opener(tokens[i+2])) {
      const after=groupEnd(tokens,i+2);
      i=tokens[i+2]==="(" && tokens[after]==="{" ? groupEnd(tokens,after) : after;
      continue;
    }
    if(tokens[i]==="macro_rules" && tokens[i+1]==="!" && opener(tokens[i+3])) {
      i=groupEnd(tokens,i+3);
      continue;
    }
    if(tokens[i]==="!" && opener(tokens[i+1])) {
      const end=groupEnd(tokens,i+1);
      const args=()=>tokens.slice(i+2,end-1).map(restore);
      if(recursive && tokens[i-1]?.startsWith(recursiveMarker)) {
        const index=Number(tokens[i-1].slice(recursiveMarker.length));
        const body=recursive.body;
        let start=index;
        while(body[start-1]==="::" && !leadingSeparator(body,start-1) && identifierToken(body[start-2])) start-=2;
        const path=body.slice(start,index+1).filter(s=>s!=="::").map(identifierName);
        if(body[start-1]==="::" && leadingSeparator(body,start-1)) { path.unshift(""); start--; }
        if(body[start-1]==="$") {
          // A metavariable prefix is not a literal caller-side path.
          if(body[start]!=="crate") { i=end; continue; }
          path[0]=origin;
          start--;
        }
        calls.push({...context(),bang:i,frames:frames(),origin,recursive:start,
          path:path.length>1 ? path : undefined,name:body[index],args:args()});
      } else if(expanded && tokens[i-2]==="::" && identifierToken(tokens[i-1])) {
        // Only inspect a forwarded expression once a rule emits it.
        // A defining-crate marker survives forwarding across crates.
        let start=i-1;
        while(tokens[start-1]==="::" && !leadingSeparator(tokens,start-1) && identifierToken(tokens[start-2])) start-=2;
        const path=tokens.slice(start,i).filter(s=>s!=="::").map(identifierName);
        if(tokens[start-1]==="::") {
          const root=site(tokens[start-2]);
          if(root) path.unshift(root);
          else if(leadingSeparator(tokens,start-1)) path.unshift("");
          else { i=end; continue; }
        }
        calls.push({...context(),bang:i,frames:frames(),origin,path,name:tokens[i-1],args:args()});
      }
      i=end;
      continue;
    }
    i++;
  }
  return {uses,helpers,calls,useFrames,tokens};
}

// The sysroot declares built-ins with the same signature for attributes
// and derives. Read the upstream registration tables to distinguish them.
export function builtinMacroKinds(t:string[]) {
  const kinds=new Map<string,"derive"|"attribute">();
  for (let i=0;i<t.length;i++) {
    if (opener(t[i])) { i=groupEnd(t,i)-1; continue; }
    if (t[i]!=="fn" || t[i+1]!=="register_builtin_macros" || t[i+2]!=="(") continue;
    const body=groupEnd(t,i+2);
    if (t[body]!=="{") continue;
    const end=groupEnd(t,body)-1;
    for (let j=body+1;j<end;j++) {
      if (opener(t[j])) { j=groupEnd(t,j)-1; continue; }
      const kind=t[j]==="register_derive" ? "derive" : t[j]==="register_attr" ? "attribute" : undefined;
      if (!kind || t[j+1]!=="!" || !opener(t[j+2])) continue;
      const close=groupEnd(t,j+2)-1;
      for (let k=j+3;k<close;) {
        if (!identifierToken(t[k]) || t[k+1]!==":") break;
        const name=t[k];
        k+=2;
        while (k<close && t[k]!==",") k=opener(t[k]) ? groupEnd(t,k) : k+1;
        kinds.set(name,kind);
        k++;
      }
      j=close;
    }
    break;
  }
  return kinds;
}

export function importRules(tokens: string[], local = false, derive = false): Rule[] {
  const arms: Rule[] = [];
  for (let i = 0; i < tokens.length;) {
    const isDerive=tokens[i]==="derive" && tokens[i+1]==="(" && tokens[i+2]===")";
    if (isDerive) i+=3;
    if (!opener(tokens[i])) return [];
    const arrow = groupEnd(tokens,i);
    if (tokens[arrow] !== "=>" || !opener(tokens[arrow+1])) return [];
    const end = groupEnd(tokens,arrow+1);
    if (derive===isDerive) arms.push({pattern:tokens.slice(i+1,arrow-1), expansion:tokens.slice(arrow+2,end-1)});
    i = end + Number([";",","].includes(tokens[end]));
  }
  return local || arms.some(({pattern,expansion}) =>
    forwardsTokens(pattern,expansion) ||
    pattern.some((t,i)=>t==="item" && pattern[i-1]===":") ||
    expansion.some((t,i)=>t==="!" && opener(expansion[i+1]) ||
      t==="extern" && expansion[i+1]==="crate" ||
      ["mod","use","macro_rules","proc_macro_derive","struct","enum","trait","type","static","fn","const"].includes(t))
  ) ? arms : [];
}

// A cfg wrapper can forward entire declarations without naming any item
// keyword. Only count a bare token stream at item level, never a capture
// inside an attribute, expression group or discarded arm.
function forwardsTokens(pattern:string[],expansion:string[]) {
  if (!pattern.includes("tt")) return false;
  for (let i=0;i<expansion.length;) {
    if (expansion[i]==="$" && expansion[i+1]==="(" && expansion[i+2]==="$" &&
        expansion[i+4]===")" && repeats(expansion[i+5]) &&
        pattern.some((t,j)=>t==="tt" && pattern[j-1]===":" && pattern[j-2]===expansion[i+3] && pattern[j-3]==="$")) return true;
    i=opener(expansion[i]) ? groupEnd(expansion,i) : i+1;
  }
  return false;
}

function repetition(tokens:string[], i:number) {
  const end = groupEnd(tokens,i+1);
  const sep = repeats(tokens[end]) ? "" : tokens[end];
  const op = end + Number(!!sep);
  if (!repeats(tokens[op])) throw new SyntaxError("無效的巨集重複規則");
  return {body:tokens.slice(i+2,end-1), sep, op:tokens[op], next:op+1};
}

// Without a separator, each iteration of $( $t:ty )* consumes one type.
// Delimiters and generic arguments belong to the current path, while the
// next unconnected identifier begins a new capture.
function adjacentTypeEnd(t:string[],i:number):number {
  const id=identifierToken;
  while (t[i]==="&" || t[i]==="*") {
    const pointer=t[i++]==="*";
    if (!pointer && t[i]==="'" && id(t[i+1])) i+=2;
    if (t[i]==="mut" || pointer && t[i]==="const") i++;
    else if (pointer) return -1;
  }
  if (t[i]==="(" || t[i]==="[") return groupEnd(t,i);
  if (t[i]==="!") return i+1;
  const bounds=t[i]==="dyn" || t[i]==="impl";
  if (bounds) i++;
  for (;;) {
    if (bounds && t[i]==="'" && id(t[i+1])) i+=2;
    else {
      if (t[i]==="::") i++;
      for (;;) {
        if (!id(t[i])) return -1;
        i++;
        if (t[i]==="<") {
          const args=turbofish(t,i);
          if (!args) return -1;
          i=args.next;
        }
        if (t[i]!=="::") break;
        i++;
      }
    }
    if (!bounds || t[i]!=="+") return i;
    i++;
  }
}

function match(pattern:string[], args:string[], pos:number, env:Captures, separator = "", adjacent = false, captured=args): number {
  for (let i=0;i<pattern.length;) {
    if (pattern[i] === "$" && pattern[i+1] === "(") {
      const rep = repetition(pattern,i);
      const rows: Captures[] = [];
      while (pos < args.length) {
        const row: Captures = new Map();
        let cursor = pos;
        if (rows.length && rep.sep && args[cursor++] !== rep.sep) break;
        // A trailing optional discriminant ends at the outer row separator.
        const stop=rep.op==="?" && rep.next===pattern.length ? separator :
          rep.op==="?" && [",",";"].includes(pattern[rep.next]) ? pattern[rep.next] : rep.sep;
        const end = match(rep.body,args,cursor,row,stop,!rep.sep && rep.op!=="?",captured);
        if (end <= cursor) break;
        rows.push(row);
        pos = end;
        if (rep.op === "?") break;
      }
      if (rep.op === "+" && !rows.length) return -1;
      const group={rows};
      for (let k=0;k<rep.body.length;k++) {
        // In a nested $(: ...)? the opening delimiter is not a variable.
        if (rep.body[k] === "$" && rep.body[k+1]!=="(" && rep.body[k+2] === ":") env.set(rep.body[k+1],group);
      }
      i = rep.next;
    } else if (pattern[i] === "$" && pattern[i+2] === ":") {
      const start = pos, kind = pattern[i+3];
      if (kind === "vis") pos = visibility(args,pos).end;
      else if (kind === "lifetime" && args[pos] === "'" && /^\w+$/.test(args[pos+1] ?? "")) pos+=2;
      else if (kind==="ty" && (adjacent && i+4===pattern.length ||
          pattern[i+4]==="$" && pattern[i+5]==="(" && pattern[i+6]==="," &&
          pattern[groupEnd(pattern,i+5)]==="?")) {
        pos=adjacentTypeEnd(args,pos);
        if (pos<=start) return -1;
      }
      else if (kind === "ty" && ([",",";",":","=>","=",">","[","{"].includes(pattern[i+4]) ||
               (i+4 === pattern.length && ["",",",";"].includes(separator)))) {
        const stop = pattern[i+4] ?? (separator || ",");
        let depth = 0;
        while (pos < args.length && (depth || args[pos] !== stop || (stop==="[" && pos===start))) {
          // Don't consume the next field or declaration after a missing delimiter.
          if (!depth && (args[pos]==="," || args[pos]===";")) return -1;
          if (args[pos] === "<") depth++;
          if (args[pos] === ">" && --depth < 0) return -1;
          pos = opener(args[pos]) ? groupEnd(args,pos) : pos+1;
        }
        if (depth || pos === start) return -1;
      }
      else if (kind === "path") {
        if (args[pos] === "::") pos++;
        while (true) {
          if (!identifierToken(args[pos])) return -1;
          pos++;
          if (args[pos] !== "::") break;
          pos++;
        }
      }
      else if (kind==="item") {
        while (args[pos]==="#" && args[pos+1]==="[") pos=groupEnd(args,pos+1);
        if (pos>=args.length) return -1;
        const after=itemEnd(args,pos);
        if (after<=pos || ![";","}"].includes(args[after-1])) return -1;
        pos=after;
      }
      else if (kind === "meta" && (i+4===pattern.length || [",",";","=>"].includes(pattern[i+4]))) {
        const stop=pattern[i+4] ?? separator;
        while (pos<args.length && args[pos]!==stop) pos=opener(args[pos]) ? groupEnd(args,pos) : pos+1;
        if (pos===start) return -1;
      }
      else if (kind === "block" && args[pos]==="{") pos=groupEnd(args,pos);
      else if (kind==="pat" || kind==="pat_param") {
        // Guards and arm separators belong to the enclosing matcher.
        // A top-level alternative belongs to pat, but separates pat_param.
        while (pos<args.length && ![",",";","=","=>","if","in"].includes(args[pos]) &&
               !(kind==="pat_param" && args[pos]==="|")) {
          pos=opener(args[pos]) ? groupEnd(args,pos) : pos+1;
        }
        if (pos===start) return -1;
      }
      else if (kind === "expr" && (i+4 === pattern.length || [",",";","=>"].includes(pattern[i+4]) ||
               ["$(,","$(;"].includes(pattern.slice(i+4,i+7).join("")))) {
        const stop = pattern[i+4] === "$" ? pattern[i+6] : pattern[i+4] ?? separator;
        // In $( $value:expr ),+ ; the last expression ends at the
        // enclosing semicolon. A semicolon inside a group stays opaque.
        // Even the final expr must leave a trailing comma for a different
        // arm. Skip a closure's parameters before looking for that comma.
        let body=pos;
        if(args[body]==="async") body++;
        if(args[body]==="move") body++;
        if(args[body]==="|") {
          body++;
          while(body<args.length && args[body]!=="|") body=opener(args[body]) ? groupEnd(args,body) : body+1;
          if(body>=args.length) return -1;
          body++;
        } else body=pos;
        pos=expressionEnd(args,body,stop || ",",adjacent && i+4===pattern.length);
        if (pos<=body) return -1;
      }
      else if ((kind === "ident" || kind === "ty") && identifierToken(args[pos])) pos++;
      else if (kind === "literal" && /^(?:["'0-9]|true$|false$|r(#{0,255})"[\s\S]*"\1$)/.test(args[pos] ?? "")) pos++;
      else if (kind === "tt" && pos < args.length) {
        // The shared lexer represents ..= as two parts. In macro_rules
        // an inclusive range operator is a single token tree.
        if(args[pos]===".." && args[pos+1]==="=") pos+=2;
        else pos=opener(args[pos]) ? groupEnd(args,pos) : pos+1;
      }
      else return -1;
      env.set(pattern[i+1],captured.slice(start,pos));
      i += 4;
    } else if (opener(pattern[i])) {
      if (args[pos] !== pattern[i]) return -1;
      const end = groupEnd(pattern,i);
      const after = groupEnd(args,pos);
      const inner = args.slice(pos+1,after-1);
      const original=captured===args ? inner : captured.slice(pos+1,after-1);
      if (match(pattern.slice(i+1,end-1),inner,0,env,"",false,original) !== inner.length) return -1;
      i=end;
      pos=after;
    } else if(pattern[i]===".." && args[pos]===".." && (pattern[i+1]==="=")!==(args[pos+1]==="=")) return -1;
    else if (pattern[i++] !== args[pos++]) return -1;
  }
  return pos;
}

export function matchCaptures(pattern:string[],args:string[]){
  const env:Captures=new Map();
  if(match(pattern,args,0,env)===args.length)return env;
}

type Substitution=(name:string,start:number,length:number)=>void;
function expand(body:string[], env:Captures, out:string[], origin:string, index = 0,record?:Substitution) {
  for (let i=0;i<body.length;) {
    if (body[i] !== "$") { out.push(body[i++]); continue; }
    if (body[i+1] !== "(") {
      if (body[i+1] === "crate") { out.push(origin); i+=2; continue; }
      if (body.slice(i+1,i+6).join("") === "{index()}") {
        out.push(String(index));
        i += 6;
        continue;
      }
      if (body[i+1] === "{" && body[i+2] === "ignore" && body[i+4] === "$" && env.has(body[i+5])) {
        i = groupEnd(body,i+1);
        continue;
      }
      if (body[i+1] === "{" && body[i+2] === "concat" && body[i+3] === "(") {
        const end=groupEnd(body,i+3);
        if (body[end]!=="}") throw new SyntaxError("未結束的巨集 concat");
        const pieces:string[]=[];
        expand(body.slice(i+4,end-1),env,pieces,origin,index);
        let name="";
        for (let j=0;j<pieces.length;j++) {
          const token=pieces[j];
          if (j%2===1) {
            if (token!==",") throw new SyntaxError("巨集 concat 缺少逗號");
          } else name+=token.startsWith('"') ? JSON.parse(token) : token;
        }
        if (!/^[\p{ID_Start}_][\p{ID_Continue}_]*$/u.test(name)) throw new SyntaxError("無效的巨集識別字");
        out.push(name);
        i=end+1;
        continue;
      }
      const value = env.get(body[i+1]);
      // A nested macro declaration can bind new metavariables of its own.
      if (!value && body[i+2] === ":") { out.push("$",body[i+1]); i+=2; continue; }
      if (!value && (out.includes("macro") || out.includes("macro_rules"))) { out.push("$",body[i+1]); i+=2; continue; }
      if (!Array.isArray(value)) throw new SyntaxError("未綁定的巨集參數 " + body[i+1]);
      record?.(body[i+1],out.length,value.length);
      out.push(...value);
      i+=2;
      continue;
    }
    const rep = repetition(body,i);
    // Independent matcher repetitions used by one transcriber advance
    // together. Several variables may refer to the same matcher rows.
    const groups=new Set<Captures[]>();
    let count:number|undefined;
    for (let k=0;k<rep.body.length;k++) {
      if (rep.body[k] !== "$") continue;
      const val = env.get(rep.body[k+1]);
      if (!val || Array.isArray(val)) continue;
      if (count!==undefined && count!==val.rows.length) throw new SyntaxError("巨集重複次數不一致 "+rep.body[k+1]);
      count=val.rows.length;
      groups.add(val.rows);
    }
    if (count===undefined) throw new SyntaxError("無法決定巨集重複次數");
    for (let n=0;n<count;n++) {
      if (n && rep.sep) out.push(rep.sep);
      const row=new Map(env);
      for (const rows of groups) for (const [key,value] of rows[n]) row.set(key,value);
      expand(rep.body,row,out,origin,n,record);
    }
    i=rep.next;
  }
}

export function expandImports(rules: Rule[], args: string[], origin = "crate"): string[] | undefined {
  return selectImportRule(rules,args,origin)?.tokens;
}

// Always match the original spelling. A positioned lookup tags just one
// captured token so repeated equal names can be distinguished after replay.
export const argumentMarker="\0argument";
export function selectImportRule(rules: Rule[], args: string[], origin:string,record?:Substitution,original?:string,traceCalls=false) {
  const input=original ? args.map(t=>t===argumentMarker ? original : t) : args;
  for (let i=0;i<rules.length;i++) {
    const rule=rules[i];
    const env: Captures = new Map();
    if (match(rule.pattern,input,0,env,"",false,args) !== args.length) continue;
    const out: string[] = [];
    // Tag literal calls before substitution. An ident captured from the
    // caller can have the same spelling without being a recursive call.
    const body=rule.expansion;
    if(traceCalls && body.includes("!")) {
      // Local macro declarations can shadow bare helper names, but
      // qualified calls outside the declarations still have a path.
      const localMacros=body.includes("macro_rules") || body.includes("macro");
      const marked=body.map((t,j)=>body[j-1]!=="$" && (!localMacros || body[j-1]==="::") &&
        !(body[j-1]==="::" && body[j-2]==="crate" && body[j-3]==="$") &&
        body[j+1]==="!" && opener(body[j+2]) && identifierToken(t) ? recursiveMarker+j : t);
      expand(marked,env,out,origin,0,record);
      const tokens=out.map(t=>t.startsWith(recursiveMarker) ? body[Number(t.slice(recursiveMarker.length))] : t);
      return {rule:i+1,tokens,recursive:{body,tokens:out}};
    }
    expand(body,env,out,origin,0,record);
    return {rule:i+1,tokens:out};
  }
}

// Only lower module-level invocations whose selected arm produces use
// items. Leave unsupported declarations in place for the normal diagnostic.
export function expandUseMacros(tokens:string[],flags:ReadonlySet<string>) {
  if (!tokens.includes("macro_rules")) return tokens;
  const text=(t:string)=>!t.startsWith("//");
  const bindings=new Map<string,{rules:Rule[];start:number;end:number}>();
  const edits=new Map<number,{end:number;body:string[]}>();
  let boundary=true;
  for (let i=0;i<tokens.length;) {
    const name=tokens[i];
    if (!text(name)) { i++; continue; }
    if (boundary && name==="macro_rules" && tokens[i+1]==="!" && opener(tokens[i+3])) {
      const end=groupEnd(tokens,i+3),id=tokens[i+2];
      const rules=importRules(tokens.slice(i+4,end-1).filter(text),true);
      const after=end+Number(tokens[end]===";");
      bindings.set(id,{rules,start:i,end:after});
      i=after;
      continue;
    }
    const def=boundary && tokens[i+1]==="!" && opener(tokens[i+2]) && bindings.get(name);
    if (def) {
      const end=groupEnd(tokens,i+2);
      if (tokens[i+2]!=="{" && tokens[end]!==";") return tokens;
      const output=expandImports(def.rules,tokens.slice(i+3,end-1).filter(text));
      if (!output) return tokens;
      const body=configure(output,flags);
      const directives:Directives={uses:[],modules:[]};
      for (let j=0;j<body.length;) {
        if (body[visibility(body,j).end]!=="use") return tokens;
        j=readDirective(body,j,directives);
      }
      if (!directives.uses.length) return tokens;
      edits.set(def.start,{end:def.end,body:[]});
      const after=end+Number(tokens[end]===";");
      edits.set(i,{end:after,body});
      i=after;
      continue;
    }
    if (opener(name)) {
      boundary=name==="{";
      i=groupEnd(tokens,i);
    } else {
      boundary=name===";";
      i++;
    }
  }
  if (!edits.size) return tokens;
  const result:string[]=[];
  for (let i=0;i<tokens.length;) {
    const edit=edits.get(i);
    if (!edit) result.push(tokens[i++]);
    else { result.push(...edit.body); i=edit.end; }
  }
  return result;
}

// A captured expression passed to another macro may still be discarded.
// Count it only in the output of a rule that emits the call directly.
export function emittedArgument(tokens:string[],expression:string[],flags:ReadonlySet<string>) {
  if(!tokens.includes(argumentMarker)) return;
  const t=configure(tokens,flags,true,true);
  const positions:number[]=[];
  for(let i=0;i<t.length;i++) {
    if(t[i]==="macro_rules" && t[i+1]==="!" && opener(t[i+3])) {
      i=groupEnd(t,i+3)-1;
      continue;
    }
    if(t[i]==="macro" && identifierToken(t[i+1]) && opener(t[i+2])) {
      const after=groupEnd(t,i+2);
      i=(t[i+2]==="(" && t[after]==="{" ? groupEnd(t,after) : after)-1;
      continue;
    }
    if((t[i]==="!" && identifierToken(t[i-1]) || t[i]==="#") && opener(t[i+1])) {
      i=groupEnd(t,i+1)-1;
      continue;
    }
    if(t[i]===argumentMarker && ![".","::","$"].includes(t[i-1]) &&
        expression.every((token,j)=>!j || t[i+j]===token)) positions.push(i);
  }
  if(positions.length) return {positions,tokens:t.map(s=>s===argumentMarker ? expression[0] : s)};
}
