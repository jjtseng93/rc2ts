import {join} from "node:path";
import {withoutNativeLibrary} from "../src/argument-prelude";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";

// Keep the structural check independent of the score. Even a short
// scalarized block can lose all its references while the file scores well.
export function meetsSourceGate(score:number,lowering:readonly string[]){
  return score>=0.6 && lowering.length===0;
}

export async function compilerDependencies(){
  const build=await Bun.build({entrypoints:["src/translate.ts"],target:"bun",metafile:true});
  if(!build.success||!build.metafile)throw Error("Unable to audit TS translator graph");
  const inputs=Object.keys(build.metafile.inputs).map(file=>file.replaceAll("\\","/"));
  if(!inputs.some(file=>file.endsWith("src/translate.ts")))throw Error("Missing translator entry");
  return inputs.filter(file=>/(^|\/)src\/(aggregate|generics|rustc|interface)\.ts$/.test(file));
}

export function auditExample(source:string,lowering:string[]=[]) {
  const ts=translate(source);
  const score=similarity(source,withoutNativeLibrary(ts));
  return {ts,score,lowering,passed:meetsSourceGate(score,lowering)};
}

if(import.meta.main){
  const files=Array.from(new Bun.Glob("examples/**/*.rs").scanSync(".")).sort();
  if(!files.length)throw Error("No examples found");
  const deps=await compilerDependencies();
  let failures=0;
  for(const file of files){
    try{
      const {ts,score,lowering,passed}=auditExample(await Bun.file(file).text(),deps);
      // The release script provides the actual JIT and AOT output directories.
      for(const dir of Bun.argv.slice(2)){
        const path=join(dir,file.slice("examples/".length,-3)+".ts");
        if(!Buffer.from(ts).equals(await Bun.file(path).bytes()))throw Error("output differs: "+path);
      }
      console.log(passed?"PASS":"BLOCK",file,(score*100).toFixed(2)+"%",...lowering);
      if(!passed)failures++;
    }catch(error){
      console.error("BLOCK",file,String(error));
      failures++;
    }
  }
  if(failures)process.exitCode=1;
}
