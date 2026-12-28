import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {basename,resolve} from "node:path";

const root=resolve(import.meta.dir,"..");

// Repacking the runtime dominates the temporary bytes written by a tree
// audit. Keep that step for callers that actually run the resulting binary.
let compact:boolean|undefined;
function splitRuntime(){
  if(compact===undefined){
    const help=Bun.spawnSync([process.execPath,"compile","--help"],{cwd:root});
    compact=help.exitCode===0&&(help.stdout.toString()+help.stderr.toString()).includes("--no-compile-runtime");
  }
  return compact;
}
function compileProbe(cwd:string,entry:string,tsconfig:string|null="output/tsconfig.json",reportOnly=false){
  const probe=resolve(cwd,process.platform==="win32"?"probe.exe":"probe");
  const build=Bun.spawnSync([process.execPath,"compile","--no-script","--aot","--explain=json",
    ...(reportOnly&&splitRuntime()?["--no-compile-runtime"]:[]),
    ...(tsconfig?["--tsconfig-override="+tsconfig]:[]),entry,"--outfile",probe],{cwd:root});
  const log=build.stdout.toString()+"\n"+build.stderr.toString();
  if(build.exitCode!==0)throw Error(entry+"\n"+log);
  const summary=log.split("\n").find(line=>line.startsWith("{") && line.includes('"causes":'));
  if(!summary)throw Error("missing AOT summary for "+entry+"\n"+log);
  const causes=JSON.parse(summary).causes;
  if(!Number.isSafeInteger(causes) || causes<0)throw Error("invalid AOT summary for "+entry);
  return {probe,causes:Number(causes),log};
}

export function buildProbe(cwd:string,entry:string,tsconfig?:string|null){
  return compileProbe(cwd,entry,tsconfig);
}

export function auditProbe(cwd:string,entry:string,tsconfig?:string|null){
  const {probe,causes,log}=compileProbe(cwd,entry,tsconfig,true);
  rmSync(probe);
  return {causes,log};
}

function entries(){
  const translated=Array.from(new Bun.Glob("output/**/*.ts").scanSync({cwd:root,onlyFiles:true}))
    .filter(file=>!file.endsWith(".d.ts"));
  if(!translated.length)throw Error("no generated TypeScript under output/");
  // token-aot.ts is the host benchmark that writes and builds four programs.
  const probes=Array.from(new Bun.Glob("tests/*-aot.ts").scanSync({cwd:root,onlyFiles:true}))
    .filter(file=>basename(file)!=="token-aot.ts");
  return [...translated.sort(),"src/rustc.ts","tests/aot.ts",...probes.sort()];
}

if(import.meta.main){
  const selected=process.argv.slice(2);
  const files=selected.length?selected:entries();
  const cwd=mkdtempSync(resolve(tmpdir(),"rc2ts-native-"));
  try{
    let failed=0;
    for(const file of files){
      const {causes,log}=auditProbe(cwd,file);
      console.log(file,causes,"causes");
      if(causes){
        console.error(log);
        failed++;
      }
    }
    console.log(files.length,"entries,",failed,"with AOT causes");
    if(failed)process.exitCode=1;
  }finally{rmSync(cwd,{recursive:true,force:true});}
}
