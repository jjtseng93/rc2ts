import {identifierName,identifierToken,groupEnd,itemEnd,rustTokens} from "./rust";
import {visibility,publicTupleField,type Visibility} from "./use";

type Pattern={kind:"param"} | {kind:"exact";path:string[]} | {kind:"slice";element:Pattern} | {kind:"named";path:string[];args:Pattern[]};
export type InherentFunctions=Map<string,{kind:"fn"|"const";pattern?:Pattern[];path:string[];vis:Visibility;arity:number;hasSelf:boolean}[]>;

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

// A tuple constructor cannot be public outside its crate if any field
// is restricted. Ignore conditional fields unless another field proves it.
export function restrictedTupleConstructor(t:string[],start:number) {
  const open=t[start]==="<" ? list(t,start)?.next : start;
  if (open===undefined || t[open]!=="(") return false;
  return list(t,open)?.parts.some(field=>{
    if (field[0]==="#" || field[0]?.startsWith("//")) return false;
    return !publicTupleField(field);
  }) ?? false;
}

// Generic arguments do not introduce new segments in a value path.
// Leave type selection to the caller, including specialized impls.
export function turbofish(t:string[],open:number) {
  if (t[open]!=="<") return;
  const args=list(t,open);
  if (args?.parts.length) return args;
}

// Only follow a named RHS. A type parameter or an associated projection
// must not be looked up as a module in the alias's defining scope.
export function aliasReceiver(t:string[],start:number) {
  const params=t[start]==="<" ? list(t,start) : {next:start,parts:[]};
  if (!params || t[params.next]!=="=") return;
  let i=params.next+1;
  const path=[t[i++]];
  if (params.parts.some(p=>p[0]===path[0])) return;
  while (t[i]==="::") { i++; path.push(t[i++]); }
  if (path.some(id=>!/^\w+$/.test(id))) return;
  if (t[i]==="<") {
    const args=list(t,i);
    if (!args) return;
    i=args.next;
  }
  if (t[i]===";") return path;
}

function appliedType(t:string[]) {
  let i=1;
  const path=[t[0]];
  while (t[i]==="::") { i++; path.push(t[i++]); }
  if (t[i]!=="<" || path.some(id=>!id || !/^\w+$/.test(id))) return;
  const args=list(t,i);
  if (args?.next===t.length && args.parts.length) return {path,parts:args.parts};
}

function sliceElement(t:string[]) {
  if (t[0]!=="[" || groupEnd(t,0)!==t.length) return;
  for (let i=1;i<t.length-1;i++) {
    if (t[i]===";") return;
    if (["(","[","{"].includes(t[i])) i=groupEnd(t,i)-1;
  }
  return t.slice(1,-1);
}

function nominalPath(t:string[]) {
  if (t.length%2===1 && t.every((id,i)=>i%2 ? id==="::" : id!=="_" && /^[A-Za-z_]\w*$/.test(id)))
    return t.filter((_,i)=>i%2===0);
}

// Only match independent parameters. A repeated variable would require
// proving the two actual arguments denote the same type.
function patterns(parts:string[][],names:Set<string>,declared=new Set(names)):Pattern[]|undefined {
  const result:Pattern[]=[];
  for (const arg of parts) {
    if (arg.length===(arg[0]==="'" ? 2 : 1) && names.delete(arg.join(""))) {
      result.push({kind:"param"});
      continue;
    }
    if (declared.has(arg[0])) return;
    const path=nominalPath(arg);
    if (path) {
      result.push({kind:"exact",path});
      continue;
    }
    const element=sliceElement(arg);
    if (element) {
      const nested=patterns([element],names,declared);
      if (!nested) return;
      result.push({kind:"slice",element:nested[0]});
      continue;
    }
    const named=appliedType(arg);
    if (!named) return;
    const args=patterns(named.parts,names,declared);
    if (!args) return;
    result.push({kind:"named",path:named.path,args});
  }
  return result;
}

export function matchesReceiver(pattern:Pattern[],actual:string[][],
    sameType:(expected:string[],actual:string[])=>boolean,
    isDefault?:(path:string[],index:number)=>boolean):boolean {
  if (pattern.length<actual.length) return false;
  return pattern.every((part,i)=>{
    if (i>=actual.length) return part.kind==="exact" && !!isDefault?.(part.path,i);
    if (part.kind==="exact") {
      const path=nominalPath(actual[i]);
      return !!path && sameType(part.path,path);
    }
    if (part.kind==="param") return actual[i].length>0;
    if (part.kind==="slice") {
      const element=sliceElement(actual[i]);
      return !!element && matchesReceiver([part.element],[element],sameType);
    }
    const named=appliedType(actual[i]);
    return !!named && sameType(part.path,named.path) && matchesReceiver(part.args,named.parts,sameType);
  });
}

// In `impl<D: Delegate<Cx = X>, X> Graph<D>`, D determines X.
// A plain bound such as D: Delegate<X> doesn't constrain X this way.
// Follow only direct equalities on parameters already tied to the receiver.
function constrainedParameters(clauses:string[][],missing:Set<string>) {
  const edges=new Map<string,string[]>();
  for (const clause of clauses) {
    if (clause[1]!==":") continue;
    const bound=appliedType(clause.slice(2));
    if (!bound || !bound.parts.every(arg=>arg.length===3 && arg[1]==="=")) continue;
    const outputs=edges.get(clause[0]) ?? [];
    for (const arg of bound.parts) outputs.push(arg[2]);
    edges.set(clause[0],outputs);
  }
  const queue=[...edges.keys()].filter(name=>!missing.has(name));
  for (const name of queue) {
    for (const output of edges.get(name) ?? []) if (missing.delete(output)) queue.push(output);
  }
  return !missing.size;
}

// A specialized impl (e.g. impl Pool<u8>) cannot supply a method for
// arbitrary Pool<T>. Check parameters missing from the receiver below.
function receiver(t:string[],i:number,end:number) {
  const params=t[i]==="<" ? list(t,i) : {next:i,parts:[]};
  if (!params) return;
  i=params.next;
  const path=[t[i++]];
  while (t[i]==="::") { i++; path.push(t[i++]); }
  if (path.some(part=>!/^\w+$/.test(part))) return;
  let pattern:Pattern[]|undefined,missing:Set<string>|undefined;
  if (params.parts.length) {
    const args=t[i]==="<" ? list(t,i) : {next:i,parts:[]};
    if (!args) return;
    const names=new Set(params.parts.map(p=>p[0]==="const" ? p[1] : p[0]==="'" ? "'"+p[1] : p[0]));
    const parsed=patterns(args.parts,names);
    if (!parsed) return;
    if (parsed.some(arg=>arg.kind!=="param")) pattern=parsed;
    for (const name of names) if (name.startsWith("'")) names.delete(name);
    if (names.size) missing=names;
    i=args.next;
  }
  // Only accept a where clause after the complete type. In particular,
  // "impl Trait for Type where ..." must never contribute inherent items.
  const where=i;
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
  if (i>=end || t[i]!=="{") return;
  if (missing) {
    const clauses=[...params.parts];
    if (where<i) {
      const extra=list(["<",...t.slice(where+1,i),">"],0);
      if (!extra) return;
      const declared=new Set(params.parts.map(p=>p[0]));
      for (const part of extra.parts) if (declared.has(part[0])) clauses.push(part);
    }
    if (!constrainedParameters(clauses,missing)) return;
  }
  return {path,body:i,pattern};
}

function selfParameter(p?:string[]) {
  if (!p) return false;
  let i=0;
  while (p[i]==="#" && p[i+1]==="[") i=groupEnd(p,i+1);
  const borrowed=p[i]==="&";
  if (borrowed) {
    i++;
    if (p[i]==="'") i+=2;
  }
  if (p[i]==="mut") i++;
  if (p[i++]!=="self") return false;
  return i===p.length || (!borrowed && p[i]===":" && i+1<p.length);
}

export function indexInherentFunctions(t:string[],start:number,end:number,table?:InherentFunctions) {
  const target=receiver(t,start+1,end);
  if (!target) return table;
  for (let j=target.body+1;j<end-1;) {
    if (t[j]==="#" && t[j+1]==="[") { j=groupEnd(t,j+1); continue; }
    const vis=visibility(t,j);
    let k=vis.end;
    if (t[k]==="const" && t[k+2]===":") {
      table ??= new Map();
      const entries=table.get(t[k+1]) ?? [];
      entries.push({kind:"const",pattern:target.pattern,path:target.path,vis:vis.scope,arity:0,hasSelf:false});
      table.set(t[k+1],entries);
    }
    while (["const","async","unsafe"].includes(t[k])) k++;
    if (t[k]==="fn") {
      const open=t[k+2]==="<" ? list(t,k+2)?.next : k+2;
      const args=open!==undefined && t[open]==="(" ? list(t,open) : undefined;
      // Rust permits Type::method as a function item. The receiver is
      // the first explicit argument when the function is used that way.
      const hasSelf=!!args && selfParameter(args.parts[0]);
      if (args && args.parts.every((p,i)=>i===0 && hasSelf || p.includes(":") && !p.slice(0,p.indexOf(":")).includes("self"))) {
        const name=identifierName(t[k+1]);
        table ??= new Map();
        const entries=table.get(name) ?? [];
        entries.push({kind:"fn",pattern:target.pattern,path:target.path,vis:vis.scope,arity:args.parts.length,hasSelf});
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
    if (t[body]==="implements") {
      do {
        body+=2;
        while(t[body]===".")body+=2;
        if(t[body]==="<")body=list(t,body)?.next??body;
      } while(t[body]===",");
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

// Required methods end in a semicolon. Provided methods have a body that
// must be skipped as a unit so local functions don't become trait members.
export function traitValues(t:string[],start:number,defaults?:Set<string>,provided?:Set<string>,associated?:Map<string,string[][]>,sized?:Set<string>) {
  const end=itemEnd(t,start);
  if (t[end-1]!=="}") return;
  let body=start+2;
  while (body<end && t[body]!=="{") {
    if (t[body]==="(" || t[body]==="[") body=groupEnd(t,body);
    else body++;
  }
  if (body>=end || groupEnd(t,body)!==end) return;
  const names=new Map<string,"fn"|"const">();
  for (let i=body+1;i<end-1;) {
    if (t[i]==="#" && t[i+1]==="[") { i=groupEnd(t,i+1); continue; }
    let j=i;
    if (t[start]==="impl" && t[j]==="default") j++;
    const next=itemEnd(t,i);
    if (next<=i || next>end-1) return;
    if (associated && t[j]==="type" && t[next-1]===";") {
      // Only bounds constrain every implementation. A default after '='
      // can be overridden, and a where clause can constrain other types.
      const paths:string[][]=[];
      if (t[j+2]===":") boundPaths(t.slice(j+3,next-1),paths);
      if (t[j+2]===":" && !t.slice(j+3,next-1).includes("?")) sized?.add(identifierName(t[j+1]));
      associated.set(identifierName(t[j+1]),paths);
    }
    if (t[j]==="const" && t[j+2]===":") {
      if (provided) {
        // An equality inside the declared type is not an initializer.
        for (let k=j+3;k<next;k++) {
          if (t[k]==="=") { provided.add(identifierName(t[j+1])); break; }
          if (["(","[","{"].includes(t[k])) k=groupEnd(t,k)-1;
          else if (t[k]==="<") k=(list(t,k)?.next ?? next)-1;
        }
      }
      names.set(identifierName(t[j+1]),"const");
      if (t[i]==="default") defaults?.add(identifierName(t[j+1]));
    }
    while (["const","async","unsafe"].includes(t[j])) j++;
    if (t[j]==="extern") {
      j++;
      if (t[j]?.startsWith('"')) j++;
    }
    if (t[j]==="fn" && ["(","<"].includes(t[j+2])) {
      if (t[next-1]==="}") provided?.add(identifierName(t[j+1]));
      names.set(identifierName(t[j+1]),"fn");
      if (t[i]==="default") defaults?.add(identifierName(t[j+1]));
    }
    i=next;
  }
  if (names.size) return names;
}

// Only a named receiver identifies a nominal type without inference.
// A parameterized impl provides evidence for the trait declaration, but
// selecting its body also requires the caller's argument types.
export function namedTraitImpl(t:string[],start:number) {
  const params=t[start+1]==="<" ? list(t,start+1) : {next:start+1,parts:[]};
  if (!params) return;
  let i=params.next;
  function path() {
    const ids=[t[i++]];
    while (t[i]==="::") { i++; ids.push(t[i++]); }
    if (ids.some(id=>!id || !/^[a-zA-Z_]\w*$/.test(id))) return;
    if (params!.parts.some(p=>p[0]===ids[0])) return;
    const args=t[i]==="<" ? list(t,i) : {next:i,parts:[]};
    if (!args) return;
    i=args.next;
    return {ids,args:args.parts};
  }
  const trait=path();
  if (!trait || t[i++]!=="for") return;
  const target=path();
  if (!target || !["{","where"].includes(t[i])) return;
  // A specialized receiver such as Wrapper<u8> cannot stand for Wrapper<T>.
  const names=new Set(params.parts.map(p=>p[0]==="const" ? p[1] : p[0]==="'" ? "'"+p[1] : p[0]));
  for (const arg of target.args) {
    const id=arg.join("");
    if (id!=="'_" && !names.delete(id)) return;
  }
  const conditional=!!(params.parts.length || trait.args.length || target.args.length || t[i]==="where");
  const defaults=new Set<string>();
  const values=traitValues(t,start,defaults);
  const sharedRegion=params.parts.length===1 && params.parts[0].length===2 && params.parts[0][0]==="'" &&
    trait.args.length===1 && target.args.length===1 && trait.args[0].join("")===params.parts[0].join("") &&
    target.args[0].join("")===params.parts[0].join("") && t[i]==="{";
  return {sharedRegion,defaults,trait:trait.ids,receiver:target.ids,values:values ?? new Map<string,"fn"|"const">(),conditional,parameterizedTrait:!!trait.args.length};
}

// The impl header is used only inside its own lexical body. A trait impl
// supplies Self too, even when the trait is absent from the caller's imports.
export function selfType(header:string[]) {
  if (header[0]==="trait") return [header[1]];
  const params=header[1]==="<" ? list(header,1) : {next:1,parts:[]};
  if (!params) return;
  let i=params.next;
  function path() {
    const absolute=header[i]==="::";
    if (absolute) i++;
    const names=[header[i++]];
    while (header[i]==="::") { i++; names.push(header[i++]); }
    if (names.some(name=>!name || !/^\w+$/.test(name))) return;
    if (header[i]==="<") {
      const args=list(header,i);
      if (!args) return;
      i=args.next;
    }
    return absolute ? ["",...names] : names;
  }
  let names=path();
  if (names && header[i]==="for") { i++; names=path(); }
  if (!names || (i<header.length && header[i]!=="where")) return;
  if (params.parts.some(p=>p[0]===names[0])) return;
  return names;
}

// A bound names the trait whose declaration a generic function item can
// refer to. Nested arguments (e.g. Iterator<Item = A<B>>) are not bounds.
function boundPaths(tokens:string[],paths:string[][]) {
  let i=0;
  while (i<tokens.length) {
    if (tokens[i]==="'") i+=2;
    else {
      if (tokens[i]==="for" && tokens[i+1]==="<") {
        const binders=list(tokens,i+1);
        if (!binders) return;
        i=binders.next;
      }
      if (tokens[i]==="[" && tokens[i+1]==="const" && tokens[i+2]==="]") i+=3;
      const optional=tokens[i]==="?";
      if (optional) i++;
      const absolute=tokens[i]==="::";
      if (absolute) i++;
      const path=[tokens[i++]];
      while (tokens[i]==="::") { i++; path.push(tokens[i++]); }
      if (path.some(id=>!id || !/^\w+$/.test(id))) return;
      if (absolute) path.unshift("");
      if (tokens[i]==="<") {
        const args=list(tokens,i);
        if (!args) return;
        i=args.next;
      }
      if (!optional) paths.push(path);
    }
    if (tokens[i++]!=="+") return;
  }
}

export function supertraitPaths(t:string[],start:number) {
  let i=start+2;
  if (t[i]==="<") {
    const args=list(t,i);
    if (!args) return;
    i=args.next;
  }
  if (t[i]!==":" && t[i]!=="=") return;
  const paths:string[][]=[];
  let end=i+1;
  while (end<t.length && !["{",";","where"].includes(t[end])) end++;
  boundPaths(t.slice(i+1,end),paths);
  if (paths.length) return paths;
}

// File-level candidates for the audit only. A nested scope or a disabled
// declaration can reuse a name, so this set never establishes a binding.
export function genericParameterNames(t:string[]) {
  const names=new Set<string>();
  for (let i=0;i<t.length;i++) {
    if (t[i]!=="<" || t[i-1]!=="impl" && !["fn","trait","struct","enum","union","type"].includes(t[i-2])) continue;
    for (const p of list(t,i)?.parts ?? []) {
      let j=0;
      while (p[j]==="#" && p[j+1]==="[") j=groupEnd(p,j+1);
      if (p[j]!=="const" && identifierToken(p[j])) names.add(identifierName(p[j]));
    }
  }
  return names;
}

// An empty result still shadows a module-level type of the same name.
export function parameterBounds(name:string,owner?:string[],fn?:string[]) {
  let paths:string[][]|undefined;
  for (const header of [owner,fn]) {
    if (!header) continue;
    const start=header[0]==="impl" ? 1 : 2;
    if (header[start]==="<") {
      const param=list(header,start)?.parts.find(p=>p[0]===name);
      if (param) {
        paths=[];
        if (param[1]===":") boundPaths(param.slice(2),paths);
      }
    }
    const where=header.indexOf("where");
    if (paths && where>=0) {
      const clauses=list(["<",...header.slice(where+1),">"],0);
      for (const part of clauses?.parts ?? [])
        if (part[0]===name && part[1]===":") boundPaths(part.slice(2),paths);
    }
  }
  return paths;
}

// A method can add bounds to an associated type declared by the impl's
// parameter. Only infer omitted lifetime arguments for a single spelling.
export function projectionBounds(receiver:string,member:string,args:string[][]|undefined,owner?:string[],fn?:string[]) {
  const paths:string[][]=[];
  let inferred:string|undefined;
  for (const header of [owner,fn]) {
    if (!header) continue;
    const where=header.indexOf("where");
    if (where<0) continue;
    const clauses=list(["<",...header.slice(where+1),">"],0);
    for (const part of clauses?.parts ?? []) {
      if (part[0]!==receiver || part[1]!=="::" || part[2]!==member) continue;
      const generic=part[3]==="<" ? list(part,3) : undefined;
      const colon=generic?.next ?? 3;
      if (part[colon]!==":") continue;
      const parameters=generic?.parts ?? [];
      if (args) {
        if (args.length!==parameters.length || args.some((arg,i)=>arg.join(" ")!==parameters[i].join(" "))) continue;
      } else {
        if (parameters.some(p=>p.length!==2 || p[0]!=="'")) continue;
        const key=part.slice(3,colon).join(" ");
        if (inferred!==undefined && inferred!==key) return [];
        inferred=key;
      }
      boundPaths(part.slice(colon+1),paths);
    }
  }
  return paths;
}

// For an associated type, prove every predicate before using a blanket
// implementation. Reject predicates with arguments or additional clauses
// that would require substitution or type inference.
export function constrainedBlanket(t:string[],start:number) {
  if (t[start+1]!=="<") return;
  const params=list(t,start+1);
  if (!params) return;
  const receiver=params.parts.at(-1);
  if (receiver?.length!==1 || !/^[a-zA-Z_]\w*$/.test(receiver[0])) return;
  const regions=params.parts.slice(0,-1);
  if (regions.some(p=>p[0]!=="'" || p.length!==2)) return;
  let i=params.next;
  function path() {
    const ids=[t[i++]];
    while (t[i]==="::") { i++; ids.push(t[i++]); }
    if (ids.every(id=>id && /^[a-zA-Z_]\w*$/.test(id)) && ids[0]!==receiver![0]) return ids;
  }
  const trait=path();
  if (!trait) return;
  if (regions.length) {
    const args=t[i]==="<" && list(t,i);
    if (!args || args.parts.length!==regions.length || args.parts.some((p,k)=>p.join(" ")!==regions[k].join(" "))) return;
    i=args.next;
  }
  if (t[i++]!=="for" || t[i++]!==receiver[0] || t[i++]!=="where" || t[i++]!==receiver[0] || t[i++]!==":") return;
  const requirements:string[][]=[];
  for (;;) {
    const bound=path();
    if (!bound) return;
    requirements.push(bound);
    if (t[i]!=="+") break;
    i++;
  }
  if (t[i]===",") i++;
  if (t[i]!=="{") return;
  const values=traitValues(t,start);
  if (values?.size) return {trait,requirements,values};
}

// Keep only blanket impls with a single receiver parameter and a bound
// whose owner can be checked. A second parameter may be related by an
// inverse trait, e.g. impl<T,U> Into<U> for T where U: From<T>.
export function blanketImpl(t:string[],start:number) {
  if (t[start+1]!=="<") return;
  const params=list(t,start+1);
  if (!params || params.parts.length<1 || params.parts.length>2) return;
  const [first,second]=params.parts;
  if (!/^[a-zA-Z_]\w*$/.test(first[0]) || first[0]==="const") return;
  let i=params.next;
  const trait=[t[i++]];
  while (t[i]==="::") { i++; trait.push(t[i++]); }
  if (!trait.every(id=>/^\w+$/.test(id))) return;
  const arg=t[i]==="<" && t[i+2]===">" ? t[i+1] : undefined;
  if (arg) i+=3;
  if (t[i++]!=="for" || t[i++]!==first[0]) return;
  let bound:string[]|undefined;
  if (second) {
    if (first.length!==1 || second.length!==1 || second[0]!==arg || t[i++]!=="where" ||
        t[i++]!==arg || t[i++]!==":") return;
    if (t[i]==="[" && t[i+1]==="const" && t[i+2]==="]") i+=3;
    bound=[t[i++]];
    while (t[i]==="::") { i++; bound.push(t[i++]); }
    if (t[i++]!=="<" || t[i++]!==first[0] || t[i++]!==">") return;
    if (t[i]===",") i++;
  } else {
    if (arg && arg!==first[0]) return;
    if (first.length>1) {
      if (first[1]!==":") return;
      let j=2;
      bound=[first[j++]];
      while (first[j]==="::") { j++; bound.push(first[j++]); }
      if (j<first.length && first.slice(j).join(" ")!=="+ ? Sized") return;
    }
  }
  if (t[i]!=="{" || bound?.some(id=>!id || !/^\w+$/.test(id))) return;
  const values=traitValues(t,start);
  if (values) return {trait,values,bound,inverse:!!second,reflexive:arg===first[0] && !bound};
}
