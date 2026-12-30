import {configure,groupEnd,tsName} from "./rust";
import {readDirective,type Directives} from "./use";

// A provider update mutates the borrowed table in place. Shorthand fields
// refer to module functions, so no initializer can observe a partial update.
export function providerModule(tokens:string[]) {
  if (!tokens.includes("mut")) return;
  if (!tokens.includes("..")) return predicateProvider(tokens) ?? borrowedCalls(tokens);
  const directives:Directives={uses:[],modules:[]};
  const functions=new Map<string,{ctx:string;context:string;key:string;input:string[];calls:DiagnosticCall[]}>();
  let update:{table:string;path:string[];fields:string[]}|undefined;
  const lines:string[]=[];
  const names=new Set<string>();
  for (let i=0;i<tokens.length;) {
    if (tokens[i].startsWith("//")) { lines.push(tokens[i++]); continue; }
    if (tokens[i]==="use") { i=readDirective(tokens,i,directives); continue; }
    if (tokens[i]!=="pub" || tokens[i+1]!=="fn" || tokens[i+3]!=="(") return;
    const name=tokens[i+2],open=groupEnd(tokens,i+3);
    if (tokens[open]!=="{" || tsName(name)!==name || names.has(name) || !/^[A-Za-z_]\w*$/.test(name)) return;
    names.add(name);
    const args=tokens.slice(i+4,open-1).join(" "),end=groupEnd(tokens,open);
    const body=tokens.slice(open+1,end-1);
    const mut=/^(\w+) : & mut (\w+(?: :: \w+)+)$/.exec(args);
    if (mut) {
      const [,table,ty]=mut,path=ty.split(" :: ");
      const rhs=/^\* (\w+) = (\w+(?: :: \w+)+) \{ ((?:\w+ , )+)\.\. \* \1 \} ;$/.exec(body.join(" "));
      if (path[0]!=="crate" || path.length!==3 || path.slice(1).some(n=>tsName(n)!==n) ||
          update || !rhs || rhs[1]!==table || rhs[2]!==ty || tsName(table)!==table) return;
      const fields=rhs[3].match(/\w+/g)!;
      if (new Set(fields).size!==fields.length || fields.includes(table) || fields.includes(name)) return;
      update={table,path,fields};
      lines.push("export function "+name+"("+table+": "+path.slice(1).join(".")+") {",
        ...fields.map(field=>"    "+table+"."+field+" = "+field+";"),"}","");
    } else {
      const pair=/^(\w+) : (\w+) < ' _ > , (\w+) : (\w+(?: :: \w+)+)$/.exec(args);
      if (!pair) return;
      const [,ctx,context,key,ty]=pair,input=ty.split(" :: ");
      if (ctx===key || [ctx,context,key,...input].some(n=>tsName(n)!==n)) return;
      const calls:DiagnosticCall[]=[];
      lines.push("export function "+name+"("+ctx+": "+context+", "+key+": "+input.join(".")+") {");
      for (let j=0;j<body.length;) {
        const stop=body.indexOf(";",j);
        if (stop<0) return;
        const call=/^(\w+) \. (\w+) \( \) \. (\w+) \( \1 \. (\w+) \( (\w+) \) , ("[^"\\]*") (?:, )?\)$/.exec(body.slice(j,stop).join(" "));
        if (!call || call[1]!==ctx || call[5]!==key || /[\r\n]/.test(call[6])) return;
        const [,,accessor,method,query,,message]=call;
        calls.push({accessor,method,query});
        lines.push("    "+ctx+"."+accessor+"()."+method+"(","        "+ctx+"."+query+"("+key+"),","        "+message+",","    );");
        j=stop+1;
      }
      lines.push("}","");
      functions.set(name,{ctx,context,key,input,calls});
    }
    i=end;
  }
  if (!update || update.fields.length!==functions.size || !update.fields.every(f=>functions.has(f)) ||
      directives.uses.some(u=>u.vis || u.glob || ![...functions.values()].some(f=>f.context===u.local))) return;
  return {functions,update,uses:directives.uses,body:lines.join("\n")};
}

type DiagnosticCall={accessor:string;method:string;query:string};
export type ProviderModule=NonNullable<ReturnType<typeof providerModule>>;

// Read the expanded query API, including cfg-selected local/extern keys.
// Only a direct LocalKey and ProvidedValue can use the public signature.
export function querySignature(tokens:string[],cfg:ReadonlySet<string>,name:string,provider:boolean) {
  for (let i=tokens.indexOf(name);i>=0;i=tokens.indexOf(name,i+1)) {
    if (tokens[i-2]!=="pub" || tokens[i-1]!=="mod" || tokens[i+1]!=="{") continue;
    const end=groupEnd(tokens,i+1);
    const body=configure(tokens.slice(i+2,end-1),cfg).join(" ");
    const key=/pub type Key < ' tcx > = (\w+) ;/.exec(body)?.[1];
    const value=/pub type Value < ' tcx > = (\w+|\( \)) ;/.exec(body)?.[1];
    if (!key || !value || (provider && (!body.includes("pub type LocalKey < ' tcx > = Key < ' tcx > ;") ||
        !body.includes("pub type ProvidedValue < ' tcx > = Value < ' tcx > ;")))) return;
    return {key,value};
  }
}

export function inherentSignature(tokens:string[],receiver:string,method:string) {
  return inherentMethod(tokens,receiver,method)?.signature;
}

export function inherentMethod(tokens:string[],receiver:string,method:string) {
  for (let i=0;i<tokens.length;i++) {
    if (["(","[","{"].includes(tokens[i])) { i=groupEnd(tokens,i)-1; continue; }
    if (tokens[i]!=="impl" || tokens[i+5]!==receiver || tokens[i+10]!=="{" ||
        tokens.slice(i+1,i+5).join(" ")!==tokens.slice(i+6,i+10).join(" ")) continue;
    const stop=groupEnd(tokens,i+10);
    for (let j=i+11;j<stop-1;j++) {
      if (["(","[","{"].includes(tokens[j])) { j=groupEnd(tokens,j)-1; continue; }
      if (tokens[j]!=="pub" || tokens[j+1]!=="fn" || tokens[j+2]!==method || tokens[j+3]!=="(") continue;
      const open=tokens.indexOf("{",j+3);
      if (open>0 && open<stop) return {signature:tokens.slice(j+3,open).join(" "),start:i,end:stop};
    }
    i=stop-1;
  }
}

// Resolve the context from the function-pointer field of this table, since
// other tables in the same expansion can select a different key or value.
export function providerContext(tokens:string[],table:string,name:string) {
  for (let i=tokens.indexOf(table);i>=0;i=tokens.indexOf(table,i+1)) {
    if (tokens[i-2]!=="pub" || tokens[i-1]!=="struct" || tokens[i+1]!=="{") continue;
    const stop=groupEnd(tokens,i+1);
    for (let j=i+2;j<stop-1;j++) {
      if (["(","[","{"].includes(tokens[j])) { j=groupEnd(tokens,j)-1; continue; }
      if (tokens[j]!=="pub" || tokens[j+1]!==name || tokens[j+2]!==":") continue;
      const ctx=tokens[j+10];
      const expected="for < ' tcx > fn ( "+ctx+" < ' tcx > , "+name+" :: LocalKey < ' tcx > , ) -> "+name+" :: ProvidedValue < ' tcx > ,";
      if (tokens.slice(j+3,j+3+expected.split(" ").length).join(" ")===expected) return ctx;
      return;
    }
  }
}

// Register a local predicate via an imported provider table. The callback
// first guards a query, then negates a method on the borrowed result.
function predicateProvider(tokens:string[]) {
  if (!tokens.includes("false") || !tokens.includes("bool")) return;
  const directives:Directives={uses:[],modules:[]};
  let i=0;
  while (tokens[i]==="use") i=readDirective(tokens,i,directives);
  if (directives.uses.length!==3 || directives.uses.some(u=>u.glob || u.vis || u.local==="_")) return;
  const docs=()=>{
    const lines:string[]=[];
    while (tokens[i]?.startsWith("//")) lines.push(tokens[i++]);
    return lines;
  };
  function take(...parts:string[]) {
    if (!parts.every((part,j)=>tokens[i+j]===part)) return false;
    i+=parts.length;
    return true;
  }
  const head=docs();
  if (!take("pub","(","super",")","fn")) return;
  const provide=tokens[i++];
  if (!take("(")) return;
  const table=tokens[i++];
  if (!take(":","&","mut")) return;
  const kind=tokens[i++];
  if (!take(")","{",table,".")) return;
  const slot=tokens[i++];
  if (!take("=")) return;
  const callback=tokens[i++];
  if (!take(";","}")) return;
  const comments=docs();
  if (!take("fn",callback,"(")) return;
  const ctx=tokens[i++];
  if (!take(":")) return;
  const context=tokens[i++];
  if (!take("<","'","_",">",",")) return;
  const id=tokens[i++];
  if (!take(":")) return;
  const key=tokens[i++];
  if (!take(")","->","bool","{")) return;
  const inner=docs();
  if (!take("if","!",ctx,".")) return;
  const guard=tokens[i++];
  if (!take("(",id,")","{","return","false",";","}","!",ctx,".")) return;
  const query=tokens[i++];
  if (!take("(",id,")",".")) return;
  const method=tokens[i++];
  if (!take("(",")","}") || i!==tokens.length) return;
  if ([provide,table,kind,slot,callback,ctx,context,id,key,guard,query,method].some(n=>
    !n || !/^[A-Za-z_]\w*$/.test(n) || tsName(n)!==n || n==="_")) return;
  if (table===callback || ctx===id || new Set([kind,context,key,provide,callback,"bool"]).size!==6 ||
      ![kind,context,key].every(n=>directives.uses.some(u=>u.local===n))) return;
  const body=[...head,"export function "+provide+"("+table+": "+kind+") {",
    "    "+table+"."+slot+" = "+callback+";","}","",...comments,
    "function "+callback+"("+ctx+": "+context+", "+id+": "+key+"): bool {",
    ...inner.map(s=>"    "+s),"    if (!"+ctx+"."+guard+"("+id+")) {","        return false;","    }","",
    "    return !"+ctx+"."+query+"("+id+")."+method+"();","}",""].join("\n");
  return {predicate:true as const,uses:directives.uses,update:{path:directives.uses.find(u=>u.local===kind)!.path,fields:[slot]},
    kind,slot,context,key,guard,query,method,body};
}

export function localQuery(tokens:string[],cfg:ReadonlySet<string>,name:string) {
  for (let i=tokens.indexOf(name);i>=0;i=tokens.indexOf(name,i+1)) {
    if (tokens[i-2]!=="pub" || tokens[i-1]!=="mod" || tokens[i+1]!=="{") continue;
    const body=configure(tokens.slice(i+2,groupEnd(tokens,i+1)-1),cfg).join(" ");
    const key=/pub type Key < ' tcx > = (\w+) ;/.exec(body)?.[1];
    const local=/pub type LocalKey < ' tcx > = < Key < ' tcx > as (crate(?: :: \w+)+) > :: (\w+) ;/.exec(body);
    if (key && local && body.includes("pub type Value < ' tcx > = bool ;") &&
        body.includes("pub type ProvidedValue < ' tcx > = Value < ' tcx > ;"))
      return {key,trait:local[1].split(" :: "),associated:local[2]};
    return;
  }
}

// Match an associated type only inside the selected impl, never inside a
// different impl or a nested function that happens to use the same names.
export function localKeyType(tokens:string[],trait:string,key:string,associated:string) {
  for (let i=0;i<tokens.length;i++) {
    if (["(","[","{"].includes(tokens[i])) { i=groupEnd(tokens,i)-1; continue; }
    if (tokens[i]!=="impl" || tokens.slice(i+1,i+5).join(" ")!==trait+" for "+key+" {") continue;
    const stop=groupEnd(tokens,i+4);
    for (let j=i+5;j<stop-1;j++) {
      if (["(","[","{"].includes(tokens[j])) { j=groupEnd(tokens,j)-1; continue; }
      if (tokens[j]==="type" && tokens[j+1]===associated && tokens[j+2]==="=" && tokens[j+4]===";")
        return tokens[j+3];
    }
    return;
  }
}

// A nested impl or a same-named type in another module cannot establish
// the conversion required by a generated query method.
export function hasKeyConversion(tokens:string[],trait:string,global:string,local:string) {
  for (let i=0;i<tokens.length;i++) {
    if (["(","[","{"].includes(tokens[i])) { i=groupEnd(tokens,i)-1; continue; }
    if (tokens[i]==="impl" && tokens.slice(i+1,i+8).join(" ")===trait+" < "+global+" > for "+local+" {") return true;
  }
  return false;
}

// A module can hand a mutable reference, or one of its fields, to several
// child functions. Keep the calls ordered and the reference identity intact.
function borrowedCalls(tokens:string[]) {
  if (!tokens.includes("mod")) return;
  const dirs:Directives={uses:[],modules:[]};
  const comments:string[]=[];
  let i=0;
  while (tokens[i]==="use" || tokens[i]==="mod" || tokens[i]?.startsWith("//")) {
    if (tokens[i].startsWith("//")) comments.push(tokens[i++]);
    else i=readDirective(tokens,i,dirs);
  }
  const [type]=dirs.uses;
  if (!type || dirs.uses.length!==1 || type.vis || type.glob || !dirs.modules.length ||
      dirs.modules.some(m=>m.body || m.vis || m.path)) return;
  const header=/^pub fn (\w+) \( (\w+) : & mut (\w+) \) \{$/.exec(tokens.slice(i,i+11).join(" "));
  if (!header || header[3]!==type.local || tokens.at(-1)!=="}") return;
  const [,name,arg,kind]=header;
  const modules=new Set(dirs.modules.map(m=>m.name));
  const ids=[name,arg,kind,...dirs.modules.map(m=>m.name)];
  if (new Set(ids).size!==ids.length || ids.some(id=>id==="_" || tsName(id)!==id)) return;
  const calls:{module:string;method:string;fields:string[]}[]=[];
  const lines=[...comments,"export function "+name+"("+arg+": "+kind+") {"];
  for (i+=11;i<tokens.length-1;) {
    const end=tokens.indexOf(";",i);
    if (end<0) return;
    const match=/^(\w+) :: (\w+) \( (& mut )?(\w+)((?: \. \w+)*) \)$/.exec(tokens.slice(i,end).join(" "));
    if (!match) return;
    const [,module,method,borrow,receiver,path]=match,fields=path.match(/\w+/g) ?? [];
    if (!modules.has(module) || receiver!==arg || !!borrow!==!!fields.length ||
        [method,...fields].some(n=>tsName(n)!==n)) return;
    calls.push({module,method,fields});
    lines.push("    "+module+"."+method+"("+[arg,...fields].join(".")+");");
    i=end+1;
  }
  if (!calls.length) return;
  return {calls,modules,type,body:[...lines,"}",""].join("\n")};
}
