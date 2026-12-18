import { groupEnd, itemEnd } from "./rust";
import { visibility, type Visibility } from "./use";

// Import discovery only. A macro can discard its input or change its name.
// Keep evidence from a syn parser and its output template separate from
// ordinary declarations. These hints must never authorize TypeScript emission.
export type ProcInput = {
  path:string[]; attribute:boolean; kind:string; name:string; vis:Visibility; constants:string[];
};
const identifier = /^(?:r#)?[\p{ID_Start}_][\p{ID_Continue}_]*$/u;

export function procInput(path:string[], attribute:boolean, args:string[]):ProcInput|undefined {
  let i=0;
  while (args[i]==="#" && args[i+1]==="[") i=groupEnd(args,i+1);
  if (args[i]==="pub" && args[i+1]==="(" && !["in","super","crate","self"].includes(args[i+2])) return;
  const {scope:vis,end} = visibility(args,i);
  const kind=args[end], name=args[end+1];
  if (!["struct","trait","enum","union"].includes(kind) || !identifier.test(name ?? "")) return;
  const constants:string[]=[];
  if (args[end+2]==="{") {
    const after=groupEnd(args,end+2);
    for (let j=end+3;j<after-1;) {
      if (args[j]==="#" && args[j+1]==="[") { j=groupEnd(args,j+1); continue; }
      if (args[j]!=="const" || !identifier.test(args[j+1] ?? "") || args[j+2]!=="=") break;
      constants.push(args[j+1]);
      j=itemEnd(args,j);
    }
  }
  return {path,attribute,kind,name,vis,constants};
}

export type ProcShape = {kind:string; constants:boolean};
function body(tokens:string[], start:number):string[] {
  const open=tokens.indexOf("{",start);
  return open<0 ? [] : tokens.slice(open+1,groupEnd(tokens,open)-1);
}

// Recognize a single forwarding function. The caller resolves the module
// through normal mod declarations, including #[path].
export function forwarded(tokens:string[]) {
  const start=tokens.indexOf("{");
  const call=body(tokens,start);
  // TokenStream adapters on the arguments and the returned stream.
  for (let i=call.length-4;i>=4;i--) {
    if (call.slice(i,i+4).join("")===".into()" && (i+4===call.length || [",",")"].includes(call[i+4]))) call.splice(i,4);
  }
  if (call[1]!=="::" || call[3]!=="(" || groupEnd(call,3)!==call.length) return;
  const params=tokens.slice(0,start).filter((_,i)=>tokens[i+1]===":");
  const args=call.slice(4,-1).filter(t=>t!==",");
  if (!params.length || params.join(",")!==args.join(",")) return;
  return {module:call[0],fn:call[2]};
}

export function procShape(tokens:string[], fn:string):ProcShape|undefined {
  const start=tokens.findIndex((t,i)=>t==="fn" && tokens[i+1]===fn);
  if (start<0) return;
  const implementation=body(tokens,start);
  const parse=implementation.indexOf("parse_macro_input");
  if (parse<0 || implementation[parse+4]!=="as") return;
  const input=implementation[parse+5];
  const impl=tokens.findIndex((t,i)=>t==="impl" && tokens[i+1]==="Parse" && tokens[i+2]==="for" && tokens[i+3]===input);
  if (impl<0) return;
  const parser=body(tokens,impl);
  // Restrict the search to tokens, so comments and string literals cannot
  // introduce a parse directive or a declaration into the result.
  const code=parser.map(t=>/^["']/.test(t) && t.length>1 ? "_" : t).join(" ");
  const fields=/let (\w+) (?:\: Visibility )?= (\w+) \. parse \( \) \? ; (?:let _ : Token ! \[ (\w+) \] = \2 \. parse|\2 \. parse :: < Token ! \[ (\w+) \] >) \( \) \? ; let (\w+) (?:\: Ident )?= \2 \. parse \( \) \? ;/.exec(code);
  if (!fields) return;
  const [,vis,,a,b,name]=fields;
  const kind=a ?? b;
  const output = implementation.includes("quote") ? implementation : parser;
  const decl="# "+vis+" "+kind+" # "+name+" {";
  for (let i=0;i<output.length;i++) {
    if (output[i]!=="quote" || output[i+1]!=="!" || output[i+2]!=="{") continue;
    const template=body(output,i+2);
    for (let j=0;j<template.length;) {
      if (template.slice(j,j+6).join(" ")===decl) {
        const constant=/(\w+) \. parse :: < Token ! \[ const \] > \( \) \? ; let (\w+) : Ident = \1 \. parse \( \) \? ;/.exec(code);
        const list=constant && new RegExp(String.raw`(\w+) \. push \( quote ! \{ [^{}]*# ${vis} const # ${constant[2]} : `).exec(code);
        return {kind,constants:!!list && template.join(" ").includes("# ( # "+list[1]+" ) *")};
      }
      j=["(","[","{"].includes(template[j]) ? groupEnd(template,j) : j+1;
    }
  }
}

// A proc macro can return a new macro which forwards named token groups
// to a callback. Only retain the envelope. The groups contain unexecuted
// quote! interpolations, so their contents and cardinality are unknown.
export type Callback = {name:string; vis:Visibility; groups:string[]; imports:string[]};

function groupNames(tokens:string[]):string[]|undefined {
  const names:string[]=[];
  for (let i=0;i<tokens.length;) {
    if (!identifier.test(tokens[i]) || tokens[i+1]!=="{") return;
    names.push(tokens[i]);
    i=groupEnd(tokens,i+1);
  }
  if (names.length) return names;
}

export function procCallback(tokens:string[],fn:string):Callback|undefined {
  const start=tokens.findIndex((t,i)=>t==="fn" && tokens[i+1]===fn);
  if (start<0) return;
  const code=body(tokens,start);
  const q=code.lastIndexOf("quote");
  if (q<0 || code.slice(q-4,q+3).join("")!=="TokenStream::from(quote!{") return;
  if (groupEnd(code,q+2)!==code.length-1 || code.at(-1)!==")") return;
  const output=body(code,q+2);
  let i=0;
  while (output[i]==="#" && output[i+1]==="[") {
    if (["cfg","cfg_attr"].includes(output[i+2])) return;
    i=groupEnd(output,i+1);
  }
  const {scope:vis,end}=visibility(output,i);
  const name=output[end+1];
  if (output[end]!=="macro" || !identifier.test(name) || output[end+2]!=="{") return;
  const arm=body(output,end+2);
  if (arm.slice(0,2).join("")!=="($" || arm.slice(3,10).join("")!==":ident!)=>{$") return;
  if (arm[10]!==arm[2] || arm[11]!=="!" || arm[12]!=="{" || groupEnd(arm,12)+1!==arm.length) return;
  const groups=groupNames(body(arm,12));
  if (groups) return {name,vis,groups,imports:callbackImports(output,groupEnd(output,end+2))};
}

// Only retain fixed imports in sibling modules of the returned macro.
// A standalone stream can emit more items, but cannot supply a path here.
function callbackImports(output:string[],i:number) {
  const imports:string[]=[];
  while (i<output.length) {
    const {end}=visibility(output,i);
    if (output[end]!=="mod" || !identifier.test(output[end+1]) || output[end+2]!=="{") break;
    const close=groupEnd(output,end+2)-1;
    const fixed:string[]=[];
    for (let j=end+3;j<close;) {
      if (output[j]==="#" && identifier.test(output[j+1])) {
        j+=2;
        continue;
      }
      const use=visibility(output,j).end;
      if (output[use]!=="use") break;
      const next=itemEnd(output,use);
      if (next>close || output[next-1]!==";") break;
      const directive=output.slice(j,next);
      if (!directive.includes("#") && !directive.includes("$")) fixed.push(...directive);
      j=next;
    }
    if (fixed.length) imports.push(...output.slice(i,end+3),...fixed,"}");
    i=close+1;
  }
  return imports;
}

// A single matching arm can have fixed declarations alongside repetitions.
// Ignore variable names, repeated items, nested impls and conditional items.
export function callbackItems(groups:string[],pattern:string[],expansion:string[]) {
  const result:{name:string;kind:string;vis:Visibility}[]=[];
  if (groupNames(pattern)?.join("::")!==groups.join("::")) return result;
  const localMacros=new Set<string>();
  for (let i=0;i<expansion.length;) {
    if (expansion[i]==="$" && expansion[i+1]==="(") {
      i=groupEnd(expansion,i+1);
      if (!["*","+","?"].includes(expansion[i])) i++;
      if (!["*","+","?"].includes(expansion[i++])) break;
      continue;
    }
    let conditional=false;
    while (expansion[i]==="#" && expansion[i+1]==="[") {
      if (["cfg","cfg_attr"].includes(expansion[i+2])) conditional=true;
      i=groupEnd(expansion,i+1);
    }
    const {scope:vis,end}=visibility(expansion,i);
    const kind=expansion[end], name=expansion[end+1];
    const next=itemEnd(expansion,end);
    if (next<=i) break;
    if (!conditional && ["enum","struct","trait","type","union"].includes(kind) && identifier.test(name)) {
      result.push({name,kind,vis});
    }
    if (!conditional && kind==="macro_rules" && name==="!") localMacros.add(expansion[end+2]);
    if (!conditional && kind==="use" && localMacros.has(name) && expansion[end+2]===";") {
      result.push({name,kind:"macro",vis});
    }
    i=next;
  }
  return result;
}

// A syn parser may read named sections and emit one module of constants
// per section. Require a chain from the parse label, through the iterator
// and quote! stream, to an interpolation in the returned module.
type Section = {label:string; module:string; vis:Visibility; stream:string; constant:string[]; output:string[]};
export function procSections(tokens:string[],fn:string):Section[] {
  const entry=tokens.findIndex((t,i)=>t==="fn" && tokens[i+1]===fn);
  if (entry<0) return [];
  const wrapper=body(tokens,entry);
  const delegate=wrapper.findIndex((t,i)=>t==="=" && wrapper[i+2]==="(");
  if (delegate<0) return [];
  const helper=tokens.findIndex((t,i)=>t==="fn" && tokens[i+1]===wrapper[delegate+1]);
  if (helper<0) return [];
  const code=body(tokens,helper);
  const output=code.lastIndexOf("quote");
  if (output<3 || code[output-1]!=="=" || code[output+2]!=="{") return [];
  const result=body(code,output+2);
  if (code[groupEnd(code,output+2)+2]!==code[output-2]) return [];
  const labels=new Map<string,string>();
  const source=tokens.map(t=>t.includes('"') ? "_" : t).join(" ");
  const parse=/parse :: < \w+ :: (\w+) > \( \) \? ; let (\w+) ; braced ! \( \2 in \w+ \) ; let (\w+) = Punctuated :: parse_terminated \( & \2 \) \? ;/g;
  for (const m of source.matchAll(parse)) labels.set(m[3],m[1]);
  const streams=new Map<string,{label:string;constant:string[]}>();
  for (let i=0;i<output;i++) {
    if (code[i]!=="for" || code[i+2]!=="in" || code[i+4]!=="." || code.slice(i+6,i+11).join("")!==".iter(){") continue;
    const label=labels.get(code[i+5]);
    if (!label) continue;
    const loop=body(code,i+10);
    const variable=loop[1];
    if (loop[0]!=="let" || loop[2]!=="=" || loop[3]!=="&" || loop[4]!==code[i+1] || loop[5]!==".") continue;
    for (let j=0;j<loop.length;j++) {
      if (loop.slice(j+1,j+10).join("")===".extend(quote!{pubconst#" && loop[j+10]===variable) streams.set(loop[j],{label,constant:body(loop,j+6)});
    }
  }
  const sections:Section[]=[];
  for (let i=0;i<result.length;) {
    if (result[i]==="#") { i=groupEnd(result,i+1); continue; }
    const {scope:vis,end}=visibility(result,i);
    const next=itemEnd(result,end);
    if (next<=i) break;
    if (result[end]==="mod" && result[end+2]==="{" && result[next-3]==="#") {
      const stream=result[next-2];
      const section=streams.get(stream);
      if (section) sections.push({...section,module:result[end+1],vis,stream,output:result});
    }
    i=next;
  }
  return sections;
}

export function sectionNames(args:string[],label:string) {
  const names:string[]=[];
  for (let i=0;i<args.length && args[i+1]==="{";) {
    const end=groupEnd(args,i+1);
    if (args[i]===label) {
      for (let j=i+2;j<end-1;) {
        if (!identifier.test(args[j])) return [];
        names.push(args[j++].replace(/^r#/,""));
        while (j<end-1 && args[j]!==",") j=["(","[","{"].includes(args[j]) ? groupEnd(args,j) : j+1;
        j++;
      }
      break;
    }
    i=end;
  }
  return names;
}
