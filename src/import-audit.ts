// Run with bun src/import-audit.ts [--json]. No Rust binaries or generated TS required.
import { resolve } from "node:path";
import { lockedDependencies,sourceOptions } from "./source-options";
import type { AuditTargets } from "./audit-targets";
import { moduleIndex } from "./modules";
import { hostCfg, targetArchitecture, rustTokens } from "./rust";
import { readDirective, type Directives } from "./use";

export function syntaxInventory(file: string, text: string) {
  const offsets: number[] = [];
  const tokens = rustTokens(text, false, offsets);
  const errors: {file:string; line:number; reason:string}[] = [];
  let externs = 0, macroInputs = 0, statements = 0, leaves = 0, templates = 0, modules = 0, inline = 0;
  for (let i = 0; i < tokens.length; i++) {
    const word = tokens[i];
    const extern = word === "extern" && tokens[i+1] === "crate";
    if (!extern && word !== "use" && word !== "mod") continue;
    if (tokens[i-1] === "$" || tokens[i-1] === "::" || tokens[i+1] === "<") continue;
    const out: Directives = {uses:[],modules:[]};
    try {
      if (word === "mod") {
        if (tokens[i+1] === "$") { templates++; continue; }
        if (tokens[i+2] === ":") { macroInputs++; continue; } // mod name: ... in macro invocations
        readDirective(tokens,i,out);
        modules++;
        if (out.modules[0].body) inline++;
        continue; // descend into inline modules as well
      }
      let end = tokens.indexOf(";",i);
      if (end === -1) end = tokens.length;
      const tree = tokens.slice(i,end+1);
      if (tree.includes("$")) {
        templates++;
        // Validate the template structure, without resolving its metavariables.
        for (let j=tree.length-1;j>=0;j--) if (tree[j] === "$") tree.splice(j,1);
      }
      readDirective(tree,0,out);
      if (extern) { externs++; i=end; continue; }
      statements++;
      leaves += out.uses.length;
      i = end;
    } catch (err) {
      if (!(err instanceof SyntaxError)) throw err;
      errors.push({file,line:text.slice(0,offsets[i]).split("\n").length,reason:err.message});
    }
  }
  return {externs,macroInputs,statements,leaves,templates,modules,inline,errors};
}

export async function auditTree(source: string, macroFiles?: Parameters<typeof moduleIndex>[3], library?:string, crateSources:readonly string[]=[], locks:readonly string[]=[], outDirs:ReadonlyMap<string,string>=new Map(), macroEnv:ReadonlyMap<string,string>=new Map(), profile:AuditTargets={}) {
  const syntax = {files:0,externs:0,macroInputs:0,statements:0,leaves:0,templates:0,modules:0,inline:0};
  const failures: ReturnType<typeof syntaxInventory>["errors"] = [];
  for (const file of new Bun.Glob("**/*.rs").scanSync({cwd:source})) {
    const report = syntaxInventory(file,await Bun.file(resolve(source,file)).text());
    syntax.files++;
    for (const key of ["externs","macroInputs","statements","leaves","templates","modules","inline"] as const) syntax[key]+=report[key];
    failures.push(...report.errors);
  }
  const {files,scopes,records,outside,included,targets} = moduleIndex(source,resolve(source,"../output"),hostCfg(profile.arch,profile.targetOS),macroFiles,library,crateSources,lockedDependencies(locks),outDirs,macroEnv,profile).audit();
  const counts: Record<string,number> = {};
  for (const r of records) counts[r.status] = (counts[r.status] ?? 0)+1;
  return {arch:targetArchitecture(profile.arch),targetOS:profile.targetOS,syntax,failures,graph:{files,scopes,counts,outside:outside.length,includes:included.length,extraTargets:targets.length},records,outside,included,targets};
}

export {lockedSources,lockedDependencies} from "./source-options";

if (import.meta.main) {
  const options=(key:string)=>Bun.argv.slice(2).filter(s=>s.startsWith(key)).map(s=>s.slice(key.length));
  const {library,macroFiles,crateSources,locks,targets:selection}=sourceOptions(Bun.argv.slice(2));
  const outDirs=new Map<string,string>();
  for (const value of options("--out-dir=")) {
    const split=value.indexOf("=");
    if (split<1 || split===value.length-1) throw new SyntaxError("需要 --out-dir=package-version=path");
    outDirs.set(value.slice(0,split),value.slice(split+1));
  }
  const macroEnv=new Map<string,string>();
  for (const pair of options("--macro-env=")) {
    const split=pair.indexOf("=");
    if (split<1) throw new SyntaxError("需要 --macro-env=NAME=value");
    macroEnv.set(pair.slice(0,split),pair.slice(split+1));
  }
  const arch=options("--arch=")[0];
  if (options("--arch=").length>1) throw new SyntaxError("每次稽核只能指定一個架構");
  const profile:AuditTargets={...selection,arch,published:options("--published="),sharedOutputs:options("--shared-output=")};
  const {records,outside,included,targets,...report} = await auditTree(resolve(import.meta.dir,"../compiler"),macroFiles,library,crateSources,locks,outDirs,macroEnv,profile);
  if (Bun.argv.includes("--json")) console.log(JSON.stringify({...report,records,outside,included,targets},null,2));
  else console.log(report);
  if (report.failures.length || report.graph.counts["module-error"] || report.graph.counts["resolution-error"] || report.graph.counts.inferred || report.graph.counts.unresolved || report.graph.counts.external) process.exitCode = 1;
}
