// Sample calls by their spelling, including qualified paths and calls inside
// active macro_rules templates. A missing result is never a successful lookup.
import {relative,resolve} from "node:path";
import {readDirective,type Directives} from "../src/use";
import {moduleIndex} from "../src/modules";
import {leadingSeparator,macroTemplateAt,pathIdentifier} from "../src/path-context";
import {groupEnd,hostCfg,identifierName,rustTokens} from "../src/rust";
import {isSourceOption,lockedDependencies,sourceOptions} from "../src/source-options";

const args=Bun.argv.slice(2);
for(const arg of args)
  if(!isSourceOption(arg) && !arg.startsWith("--arch=") && !arg.startsWith("--macro=") && arg!=="--json" && arg!=="--import-macros")
    throw new Error("未知選項 "+arg);
const names=new Set(args.filter(a=>a.startsWith("--macro=")).map(a=>identifierName(a.slice(8))));
const files=[...new Bun.Glob("**/*.rs").scanSync("compiler")].sort();
const inventory=args.includes("--import-macros");
const externalNames=new Set<string>(),proceduralNames=new Set<string>();
const arch=args.find(a=>a.startsWith("--arch="))?.slice(7) ?? process.arch;
const sources=sourceOptions(args);
const index=moduleIndex("compiler","output",hostCfg(arch,sources.targets.targetOS),sources.macroFiles,sources.library,
  sources.crateSources,lockedDependencies(sources.locks),sources.outDirs,sources.macroEnv,sources.targets);

function callStart(t:string[],i:number) {
  let start=i;
  while(t[start-1]==="::" && !leadingSeparator(t,start-1) && pathIdentifier(t[start-2])) start-=2;
  if(t[start-1]==="::" && leadingSeparator(t,start-1)) start--;
  return start;
}

if(inventory) {
  // Discover by spelling, then let the module index check each concrete
  // binding. Walk reverse call edges to include forwarding wrappers.
  const wrappers=new Map<string,Set<string>>(),aliases=new Map<string,Set<string>>();
  function forward(target:string,name:string) {
    const parents=wrappers.get(target) ?? new Set<string>();
    parents.add(name);
    wrappers.set(target,parents);
  }
  for(const file of files) {
    const source=await Bun.file(resolve("compiler",file)).text();
    if(!source.includes("macro") && !source.includes("!") && !source.includes("use")) continue;
    const offsets:number[]=[],t=rustTokens(source,false,offsets);
    const prefixes=new Set<string>();
    const checked=new Set<string>(),called=new Set<string>();
    for(let i=1;i<t.length;i++) if(t[i]==="!" && ["(","[","{"].includes(t[i+1]) && pathIdentifier(t[i-1]))
      called.add(identifierName(t[i-1]));
    function discover(path:string[],local=path.at(-1)!,offset?:number) {
      if(!pathIdentifier(local)) return;
      const key=JSON.stringify([path,local,offset]);
      if(checked.has(key)) return;
      checked.add(key);
      try {
        const kind=index.importMacroKind(resolve("compiler",file),path,offset);
        if(kind==="dependency") externalNames.add(local);
        if(kind==="procedural") proceduralNames.add(local);
      } catch(error) {
        if(!(error instanceof SyntaxError)) throw error;
      }
    }
    // Alias-only reexports may be in files with no macro definitions
    // or calls. Parse the whole use tree so groups and raw names work.
    for(let i=0;i<t.length;i++) {
      if(t[i]!=="use" || t[i+1]==="<") continue;
      const directives:Directives={uses:[],modules:[]};
      try {
        const end=readDirective(t,i,directives);
        for(const use of directives.uses) {
          const name=use.path.at(-1);
          if(!use.glob && pathIdentifier(use.local)) prefixes.add(use.local);
          if(use.selfImport || use.extern) continue;
          if(use.glob) {
            for(const local of called) discover([...use.path,local],local);
          } else if(name) {
            if(name!==use.local || called.has(name)) discover(use.path,use.local);
            if(name!==use.local && pathIdentifier(use.local)) {
              const locals=aliases.get(name) ?? new Set<string>();
              locals.add(use.local);
              aliases.set(name,locals);
            }
          }
        }
        if(end>i) i=end-1;
      } catch(error) {
        // A template with unsubstituted metavariables has no fixed alias.
        if(!(error instanceof SyntaxError)) throw error;
      }
    }
    for(let i=0;i<t.length;i++) {
      // A producer invocation can supply a bare callback name, as in
      // producer! { define_queries! }. The callback has no argument group.
      if(t[i+1]==="!" && ["(","[","{"].includes(t[i+2]) && t[i+4]==="!" &&
          [")","]","}"].includes(t[i+5]) && pathIdentifier(t[i]) && pathIdentifier(t[i+3]))
        forward(identifierName(t[i+3]),identifierName(t[i]));
      if(t[i+1]==="!" && pathIdentifier(t[i]) && ["(","[","{"].includes(t[i+2])) {
        const start=callStart(t,i);
        if(t[start-1]!=="$") {
          const path=t.slice(start,i+1).filter(s=>s!=="::").map(identifierName);
          if(t[start]==="::") path.unshift("");
          discover(path);
          // The same module alias can refer to different crates in
          // sibling blocks. Resolve these occurrences at their own use.
          if(path.length>1 && prefixes.has(path[0])) discover(path,path.at(-1),offsets[start]);
        }
      }
      const named=t[i]==="macro";
      if(!named && !(t[i]==="macro_rules" && t[i+1]==="!")) continue;
      const open=i+(named ? 2 : 3);
      if(!pathIdentifier(t[open-1]) || !["(","[","{"].includes(t[open])) continue;
      const name=identifierName(t[open-1]);
      let end=groupEnd(t,open);
      if(named && t[open]==="(" && t[end]==="{") end=groupEnd(t,end);
      for(let j=open+1;j<end;j++) {
        if(t[j]==="use") names.add(name);
        if(t[j+1]!=="!" || !pathIdentifier(t[j]) || !["(","[","{"].includes(t[j+2])) continue;
        forward(identifierName(t[j]),name);
        // An external helper's definition is outside the inventory tree.
        // Include its caller if the available source declares imports.
        const start=callStart(t,j);
        if(t[start-1]!=="$" && !names.has(name)) {
          const path=t.slice(start,j+1).filter(s=>s!=="::").map(identifierName);
          if(t[start]==="::") path.unshift("");
          discover(path);
          if(start===j) continue;
          try {
            if(index.resolveMacroRuleImports(resolve("compiler",file),path)?.length) names.add(name);
          } catch(error) {
            // A template may be in a target disabled by the active cfg.
            if(!(error instanceof SyntaxError)) throw error;
          }
        }
      }
      i=end-1;
    }
  }
  for(const name of proceduralNames)
    for(const alias of aliases.get(name) ?? []) proceduralNames.add(alias);
  for(const external of externalNames) {
    for(const alias of aliases.get(external) ?? []) externalNames.add(alias);
    for(const parent of wrappers.get(external) ?? []) names.add(parent);
  }
  for(const name of names) {
    for(const alias of aliases.get(name) ?? []) names.add(alias);
    for(const parent of wrappers.get(name) ?? []) names.add(parent);
  }
}
if(!inventory && !names.size || ![...names].every(pathIdentifier)) throw new Error("需要 --macro=巨集名稱");
type Result=ReturnType<typeof index.resolveMacroInvocationImportsAt>;
function describe(result:Result,callOffset?:number,error?:string) {
  const imports=result?.imports.map(r=>({...r,provider:r.provider && relative(process.cwd(),r.provider)}));
  const patterns=result?.patterns.map(r=>({...r,provider:r.provider && relative(process.cwd(),r.provider)}));
  const located=!!result && (!!result.selected.length || !!imports?.some(r=>r.rule===0)) && !result.unresolved.length && !error &&
    !!imports?.every(r=>r.provider && !r.error);
  const recursiveCalls=result?.recursiveCalls?.map(r=>({...r,file:relative(resolve("compiler"),r.file)}));
  return {callOffset,error,located,recursiveCalls,producer:result?.producer,selected:result?.selected,unresolved:result?.unresolved,imports,patterns};
}
type Site={file:string;offset:number;line:number;path:string;template:boolean;via?:{file:string;offset:number;call:number;located:boolean}[];calls:ReturnType<typeof describe>[]};
const records:Site[]=[];
for(const file of files) {
  const src=resolve("compiler",file),source=await Bun.file(src).text();
  if(![...names,...externalNames,...proceduralNames].some(name=>source.includes(name))) continue;
  const offsets:number[]=[],t=rustTokens(source,false,offsets);
  for(let i=0;i<t.length;i++) {
    if(t[i+1]!=="!" || !["(","[","{"].includes(t[i+2])) continue;
    const name=identifierName(t[i]),externalOnly=!names.has(name);
    if(externalOnly && !externalNames.has(name) && !proceduralNames.has(name)) continue;
    const start=callStart(t,i);
    // $crate helper calls are already traced from the enclosing invocation.
    if(t[start-1]==="$") continue;
    const offset=offsets[start],template=macroTemplateAt(t,start)!==undefined;
    // External calls inside templates are accounted for by the enclosing
    // rule. Counting them again would duplicate each generated module.
    if(externalOnly && template) continue;
    const site:Site={file,offset,line:source.slice(0,offset).split("\n").length,path:t.slice(start,i+1).join(""),template,calls:[]};
    records.push(site);
    try {
      if(template) {
        for(const row of index.resolveMacroPathsAt(src,offset,undefined,true))
          site.calls.push(describe(row.invocationImports,row.callOffset,row.error));
      } else {
        const procedural=proceduralNames.has(name) && index.importMacroKind(src,[],offset)==="procedural";
        if(externalOnly && !procedural && !externalNames.has(name)) { records.pop(); continue; }
        const result=index.resolveMacroInvocationImportsAt(src,offset,{externalOnly:externalOnly && !procedural});
        if(externalOnly && !result) { records.pop(); continue; }
        site.calls.push(describe(result));
      }
    } catch(e) {
      if(!(e instanceof SyntaxError)) throw e;
      site.calls.push(describe(undefined,undefined,e.message));
    }
  }
}
// A recursive call is already checked and counted by its root. Attach
// the evidence to its template location without duplicating providers.
const templates=new Map(records.filter(r=>r.template).map(r=>[r.file+"#"+r.offset,r]));
for(const {file,offset,calls} of records) for(const [call,result] of calls.entries()) {
  for(const edge of result.recursiveCalls ?? []) {
    if(edge.offset===undefined) continue;
    const site=templates.get(edge.file+"#"+edge.offset);
    if(site) (site.via??=[]).push({file,offset,call,located:result.located});
  }
}
const missing=records.filter(r=>(!r.calls.length && !r.via?.length) || r.calls.some(c=>!c.located) ||
  r.via?.some(c=>!c.located));
const calls=records.flatMap(r=>r.calls.filter(c=>c.callOffset===undefined ||
  !r.via?.some(v=>v.file===r.file && v.offset===c.callOffset && v.located && c.located))),imports=calls.flatMap(c=>c.imports ?? []);
const patterns=calls.flatMap(c=>c.patterns ?? []);
const summary={arch,...(inventory && {names:[...names].sort(),externalNames:[...externalNames].sort(),proceduralNames:[...proceduralNames].sort()}),
  unobservedTemplates:missing.filter(r=>r.template && !r.calls.length && !r.via?.length).length,
  recursiveTemplates:records.filter(r=>r.via?.length).length,positions:records.length,templates:records.filter(r=>r.template).length,
  missing:missing.length,calls:calls.length,located:calls.filter(c=>c.located).length,
  patternPaths:patterns.length,variants:patterns.filter(r=>r.variant).length,
  imports:imports.length,providers:imports.filter(r=>r.provider).length};
if(args.includes("--json")) console.log(JSON.stringify({...summary,records}));
else {
  console.log(summary);
  for(const site of missing) console.log(site.file+":"+site.line,site.path,site.calls);
}
