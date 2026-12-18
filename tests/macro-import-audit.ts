// Sample calls by their spelling, including qualified paths and calls inside
// active macro_rules templates. A missing result is never a successful lookup.
import {relative,resolve} from "node:path";
import {moduleIndex} from "../src/modules";
import {leadingSeparator,macroTemplateAt,pathIdentifier} from "../src/path-context";
import {hostCfg,identifierName,rustTokens} from "../src/rust";
import {isSourceOption,lockedDependencies,sourceOptions} from "../src/source-options";

const args=Bun.argv.slice(2);
for(const arg of args)
  if(!isSourceOption(arg) && !arg.startsWith("--arch=") && !arg.startsWith("--macro=") && arg!=="--json")
    throw new Error("未知選項 "+arg);
const names=new Set(args.filter(a=>a.startsWith("--macro=")).map(a=>identifierName(a.slice(8))));
if(!names.size || ![...names].every(pathIdentifier)) throw new Error("需要 --macro=巨集名稱");
const arch=args.find(a=>a.startsWith("--arch="))?.slice(7) ?? process.arch;
const sources=sourceOptions(args);
const index=moduleIndex("compiler","output",hostCfg(arch,sources.targets.targetOS),sources.macroFiles,sources.library,
  sources.crateSources,lockedDependencies(sources.locks),sources.outDirs,sources.macroEnv,sources.targets);

type Result=ReturnType<typeof index.resolveMacroInvocationImportsAt>;
function describe(result:Result,callOffset?:number,error?:string) {
  const imports=result?.imports.map(r=>({...r,provider:r.provider && relative(process.cwd(),r.provider)}));
  const patterns=result?.patterns.map(r=>({...r,provider:r.provider && relative(process.cwd(),r.provider)}));
  const located=!!result?.selected.length && !result.unresolved.length && !error &&
    !!imports?.every(r=>r.provider && !r.error);
  return {callOffset,error,located,producer:result?.producer,selected:result?.selected,unresolved:result?.unresolved,imports,patterns};
}
type Site={file:string;offset:number;line:number;path:string;template:boolean;calls:ReturnType<typeof describe>[]};
const records:Site[]=[];
for(const file of [...new Bun.Glob("**/*.rs").scanSync("compiler")].sort()) {
  const src=resolve("compiler",file),source=await Bun.file(src).text();
  if(![...names].some(name=>source.includes(name))) continue;
  const offsets:number[]=[],t=rustTokens(source,false,offsets);
  for(let i=0;i<t.length;i++) {
    if(t[i+1]!=="!" || !names.has(identifierName(t[i])) || !["(","[","{"].includes(t[i+2])) continue;
    let start=i;
    while(t[start-1]==="::" && !leadingSeparator(t,start-1) && pathIdentifier(t[start-2])) start-=2;
    if(t[start-1]==="::" && leadingSeparator(t,start-1)) start--;
    // $crate helper calls are already traced from the enclosing invocation.
    if(t[start-1]==="$") continue;
    const offset=offsets[start],template=macroTemplateAt(t,start)!==undefined;
    const site:Site={file,offset,line:source.slice(0,offset).split("\n").length,path:t.slice(start,i+1).join(""),template,calls:[]};
    records.push(site);
    try {
      if(template) {
        for(const row of index.resolveMacroPathsAt(src,offset,undefined,true))
          site.calls.push(describe(row.invocationImports,row.callOffset,row.error));
      } else site.calls.push(describe(index.resolveMacroInvocationImportsAt(src,offset)));
    } catch(e) {
      if(!(e instanceof SyntaxError)) throw e;
      site.calls.push(describe(undefined,undefined,e.message));
    }
  }
}
const missing=records.filter(r=>!r.calls.length || r.calls.some(c=>!c.located));
const calls=records.flatMap(r=>r.calls),imports=calls.flatMap(c=>c.imports ?? []);
const patterns=calls.flatMap(c=>c.patterns ?? []);
const summary={arch,positions:records.length,templates:records.filter(r=>r.template).length,
  missing:missing.length,calls:calls.length,located:calls.filter(c=>c.located).length,
  patternPaths:patterns.length,variants:patterns.filter(r=>r.variant).length,
  imports:imports.length,providers:imports.filter(r=>r.provider).length};
if(args.includes("--json")) console.log(JSON.stringify({...summary,records}));
else {
  console.log(summary);
  for(const site of missing) console.log(site.file+":"+site.line,site.path,site.calls);
}
