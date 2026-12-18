// Check source positions once per active physical file. The module graph
// separately checks files compiled in more than one target or namespace.
import {resolve} from "node:path";
import {moduleIndex} from "../src/modules";
import {macroTemplateAt} from "../src/path-context";
import {readDirective} from "../src/use";
import {hostCfg,rustTokens,targetArchitecture} from "../src/rust";
import {isSourceOption,lockedDependencies,sourceOptions} from "../src/source-options";

const args=Bun.argv.slice(2);
const values=(prefix:string)=>args.filter(a=>a.startsWith(prefix)).map(a=>a.slice(prefix.length));
for (const arg of args) if (!isSourceOption(arg) && arg!=="--json" && arg!=="--expansions" &&
    !["--arch=","--shared-output=","--published="].some(prefix=>arg.startsWith(prefix)))
  throw new Error("未知選項 "+arg);
if (values("--arch=").length>1) throw new Error("每次稽核只能指定一個架構");
const arch=values("--arch=")[0],root=resolve("compiler");
const {macroFiles,library,crateSources,locks,outDirs,macroEnv,targets}=sourceOptions(args);
const index=moduleIndex(root,resolve("output"),hostCfg(arch,targets.targetOS),macroFiles,library,
  crateSources,lockedDependencies(locks),outDirs,macroEnv,{...targets,arch,
    published:values("--published="),sharedOutputs:values("--shared-output=")});
const graph=index.audit(),outside=new Set(graph.outside);
const failures:{file:string;offset?:number;error:string}[]=[];
type Leaf={offset:number;calls:number;located:number;errors:string[]};
const expand=args.includes("--expansions");
const deferred:{file:string;offset:number;template:boolean;leaves?:Leaf[]}[]=[];

// Keep source offsets while replacing metavariables by their identifier
// for use-tree parsing. Resolve only after replaying the real arguments.
function replay(src:string,tokens:string[],offsets:number[],start:number,template:boolean) {
  const end=tokens.indexOf(";",start);
  if(end<0) throw new SyntaxError("匯入缺少分號");
  const sigil=template ? "$" : "#";
  const tree:string[]=[],positions:number[]=[];
  for(let i=start;i<=end;i++) {
    if(tokens[i]===sigil) continue;
    tree.push(tokens[i]);
    positions.push(offsets[tokens[i-1]===sigil ? i-1 : i]);
  }
  const leaves:Leaf[]=[];
  readDirective(tree,0,{uses:[],modules:[]},(_,leaf)=>{
    const offset=positions[leaf];
    const rows=template ? index.resolveMacroPathsAt(src,offset) : index.resolveQuotePathsAt(src,offset);
    const located=rows.filter(r=>r.item && !r.item.external && !r.item.inferred).length;
    leaves.push({offset,calls:rows.length,located,errors:[...new Set(rows.flatMap(r=>r.error ? [r.error] : []))]});
  });
  return leaves;
}
let files=0,bindings=0,aliases=0,located=0;
for (const file of [...new Bun.Glob("**/*.rs").scanSync(root)].sort()) {
  if (outside.has(file)) continue;
  files++;
  const src=resolve(root,file);
  try {
    const result=index.resolveFileImports(src);
    for (const row of result.bindings) {
      bindings++;
      if (row.aliasOffset!==undefined) aliases++;
      if (row.item && !row.item.inferred && !row.item.external) located++;
      else failures.push({file,offset:row.offset,error:row.error ?? row.directive.path.join("::")});
    }
    if (!result.skipped.length) continue;
    const offsets:number[]=[],tokens=rustTokens(await Bun.file(src).text(),false,offsets);
    for (const offset of result.skipped) {
      const at=offsets.indexOf(offset),template=macroTemplateAt(tokens,at)!==undefined;
      deferred.push({file,offset,template,leaves:expand ? replay(src,tokens,offsets,at,template) : undefined});
    }
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    failures.push({file,error:error.message});
  }
}
const graphErrors=graph.records.filter(r=>["external","inferred","module-error","resolution-error","unresolved"].includes(r.status));
const leaves=deferred.flatMap(d=>d.leaves ?? []);
const incomplete=leaves.filter(l=>l.calls!==l.located);
const expansions=expand ? {leaves:leaves.length,unobserved:leaves.filter(l=>!l.calls).length,
  calls:leaves.reduce((n,l)=>n+l.calls,0),located:leaves.reduce((n,l)=>n+l.located,0),incomplete} : undefined;
const report={expansions,arch:targetArchitecture(arch),files,bindings,aliases,located,skipped:deferred.length,
  templates:deferred.filter(r=>r.template).length,failures,graphErrors};
if (args.includes("--json")) console.log(JSON.stringify({...report,deferred,outside:graph.outside}));
else console.log(report);
if (graphErrors.length || failures.length || incomplete.length) process.exitCode=1;
