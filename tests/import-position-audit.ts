// Check source positions once per active physical file. The module graph
// separately checks files compiled in more than one target or namespace.
import {resolve} from "node:path";
import {moduleIndex} from "../src/modules";
import {macroTemplateAt} from "../src/path-context";
import {hostCfg,rustTokens,targetArchitecture} from "../src/rust";
import {isSourceOption,lockedDependencies,sourceOptions} from "../src/source-options";

const args=Bun.argv.slice(2);
const values=(prefix:string)=>args.filter(a=>a.startsWith(prefix)).map(a=>a.slice(prefix.length));
for (const arg of args) if (!isSourceOption(arg) && arg!=="--json" &&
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
const deferred:{file:string;offset:number;template:boolean}[]=[];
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
    for (const offset of result.skipped)
      deferred.push({file,offset,template:macroTemplateAt(tokens,offsets.indexOf(offset))!==undefined});
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    failures.push({file,error:error.message});
  }
}
const graphErrors=graph.records.filter(r=>["external","inferred","module-error","resolution-error","unresolved"].includes(r.status));
const report={arch:targetArchitecture(arch),files,bindings,aliases,located,skipped:deferred.length,
  templates:deferred.filter(r=>r.template).length,failures,graphErrors};
if (args.includes("--json")) console.log(JSON.stringify({...report,deferred,outside:graph.outside}));
else console.log(report);
if (graphErrors.length || failures.length) process.exitCode=1;
