import {groupEnd,itemEnd,rustTokens} from "./rust";
import {visibility,type Visibility} from "./use";

export type StaticFunctions=Map<string,{path:string[];vis:Visibility;arity:number}[]>;

// Split only at top-level commas. Bounds can contain nested type arguments,
// function signatures and const blocks in both Rust and generated TS.
function list(t:string[],open:number) {
  const close=t[open]==="<" ? ">" : ")";
  const parts:string[][]=[];
  let depth=0,start=open+1;
  for (let j=start;j<t.length;j++) {
    const token=t[j];
    if (["(","[","{"].includes(token)) { j=groupEnd(t,j)-1; continue; }
    if (!depth && (token===close || token===",")) {
      if (j>start) parts.push(t.slice(start,j));
      if (token===close) return {parts,next:j+1};
      start=j+1;
    } else if (token==="<") depth++;
    else if (token===">" && depth) depth--;
    else if ([";",")","}"].includes(token)) return;
  }
}

// A specialized impl (e.g. impl Pool<u8>) cannot supply a method for
// arbitrary Pool<T>. Require a one-to-one binding of the impl parameters.
function receiver(t:string[],i:number,end:number) {
  const params=t[i]==="<" ? list(t,i) : {next:i,parts:[]};
  if (!params) return;
  i=params.next;
  const path=[t[i++]];
  while (t[i]==="::") { i++; path.push(t[i++]); }
  if (path.some(part=>!/^\w+$/.test(part))) return;
  if (params.parts.length) {
    if (t[i]!=="<") return;
    const args=list(t,i);
    if (!args || args.parts.length!==params.parts.length) return;
    const names=new Set(params.parts.map(p=>p[0]==="const" ? p[1] : p[0]==="'" ? "'"+p[1] : p[0]));
    for (const arg of args.parts) {
      if (arg.length!==(arg[0]==="'" ? 2 : 1) || !names.delete(arg.join(""))) return;
    }
    i=args.next;
  }
  // Only accept a where clause after the complete type. In particular,
  // "impl Trait for Type where ..." must never contribute inherent items.
  if (t[i]==="where") {
    while (++i<end && t[i]!=="{") {
      if (t[i]==="(" || t[i]==="[") i=groupEnd(t,i)-1;
      else if (t[i]==="<") {
        const bound=list(t,i);
        if (!bound) return;
        i=bound.next-1;
      }
    }
  }
  if (i<end && t[i]==="{") return {path,body:i};
}

export function indexStaticFunctions(t:string[],start:number,end:number,table?:StaticFunctions) {
  const target=receiver(t,start+1,end);
  if (!target) return table;
  for (let j=target.body+1;j<end-1;) {
    if (t[j]==="#" && t[j+1]==="[") { j=groupEnd(t,j+1); continue; }
    const vis=visibility(t,j);
    let k=vis.end;
    while (["const","async","unsafe"].includes(t[k])) k++;
    if (t[k]==="fn") {
      const open=t[k+2]==="<" ? list(t,k+2)?.next : k+2;
      const args=open!==undefined && t[open]==="(" ? list(t,open) : undefined;
      // Every associated function argument has a pattern and a type.
      // Exclude receivers, including typed self and borrowed self.
      if (args && args.parts.every(p=>p.includes(":") && !p.slice(0,p.indexOf(":")).includes("self"))) {
        const name=t[k+1];
        table ??= new Map();
        const entries=table.get(name) ?? [];
        entries.push({path:target.path,vis:vis.scope,arity:args.parts.length});
        table.set(name,entries);
      }
    }
    const next=itemEnd(t,j);
    if (next<=j) break;
    j=next;
  }
  return table;
}

// Check the actual class body. TypeTree, for example, extends fmt.TypeTree.
export function hasStaticMethod(ts:string,owner:string,name:string,arity:number) {
  const t=rustTokens(ts,false);
  for (let i=0;i<t.length;i++) {
    if (["{","(","["].includes(t[i])) { i=groupEnd(t,i)-1; continue; }
    if (t[i]!=="export") continue;
    const decl=t[i+1]==="abstract" ? i+2 : i+1;
    if (t[decl]!=="class" || t[decl+1]!==owner) continue;
    let body=decl+2;
    if (t[body]==="<") body=list(t,body)?.next ?? body;
    if (t[body]==="extends") {
      body+=2;
      while (t[body]===".") body+=2;
      if (t[body]==="<") body=list(t,body)?.next ?? body;
    }
    if (t[body]!=="{") return false;
    const stop=groupEnd(t,body)-1;
    for (let j=body+1;j<stop;j++) {
      if (["{","(","["].includes(t[j])) { j=groupEnd(t,j)-1; continue; }
      if (t[j]!=="static" || t[j+1]!==name || ["private","protected"].includes(t[j-1])) continue;
      const open=t[j+2]==="<" ? list(t,j+2)?.next : j+2;
      if (open!==undefined && t[open]==="(" && list(t,open)?.parts.length===arity) return true;
    }
  }
  return false;
}
