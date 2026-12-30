import {expect} from "bun:test";
import {join} from "node:path";
import {readFileSync} from "node:fs";
import {fileSimilarity} from "../src/similarity-review";
import {buildProbe,auditProbe} from "./native-audit";

const root=join(import.meta.dir,"..");
const cli=join(root,"rustc.ts");
const clang=Bun.which("clang")??Bun.which("clang-19");
export type Run={
  args:string[];out:string|Uint8Array|((entry:string)=>string);status?:number;err?:string;
};
export function ok(dir:string,command:string[]){
  const p=Bun.spawnSync(command,{cwd:dir,timeout:120_000,stdin:"ignore"});
  expect(p.exitCode,command.join(" ")+"\n"+p.stderr.toString()).toBe(0);
  return p.stdout.toString();
}
export function compiler(dir:string){
  ok(dir,[process.execPath,cli,"--build-aot"]);
  return join(dir,process.platform==="win32"?"rustc.exe":"rustc");
}
export function checkRuns(dir:string,commands:string[][],cases:Run[]){
  for(const run of cases){
    for(const cmd of commands){
      const p=Bun.spawnSync([...cmd,...run.args],{cwd:dir,timeout:30_000,stdin:"ignore"});
      const label=cmd.join(" ")+" "+JSON.stringify(run.args);
      expect(p.exitCode,label+"\n"+p.stderr.toString()).toBe(run.status??0);
      expect(p.stderr,label).toEqual(Buffer.from(run.err??""));
      const output=typeof run.out==="function"?run.out(cmd.at(-1)!):run.out;
      expect(p.stdout,label).toEqual(Buffer.from(output));
    }
  }
}

// Build once per compiler mode. AOT of the TS *product* is an additional
// check, independent of the standalone AOT compiler used for the second run.
export async function checkTool(dir:string,native:string,name:string,source:string,runs:Run[]){
  const input=join(dir,name+".rs");
  await Bun.write(input,source);
  const commands:string[][]=[];
  for(const mode of ["jit","aot"]){
    const cmd=mode==="jit"?[process.execPath,cli]:[native];
    ok(dir,[...cmd,input,"--emit=ts,mir,llvm-ir","--out-dir",mode]);
    const base=join(dir,mode,name);
    commands.push([process.execPath,base+".ts"]);
    if(clang){
      ok(dir,[clang,"-Wno-override-module",mode==="jit"?"-O0":"-O2",base+".ll","-lm","-o",base]);
      commands.push([base]);
    }
  }
  for(const ext of ["ts","mir","ll"]){
    const file=name+"."+ext;
    expect(readFileSync(join(dir,"jit",file)),file).toEqual(readFileSync(join(dir,"aot",file)));
  }
  const ts=join(dir,"jit",name+".ts");
  const grade=fileSimilarity(input,source,readFileSync(ts,"utf8"));
  expect(grade.rawScore,name).toBeGreaterThanOrEqual(.60);
  const {probe,causes,log}=buildProbe(dir,ts,null);
  expect(causes,log).toBe(0);
  commands.push([probe]);
  checkRuns(dir,commands,runs);
}

// Tree mode grades each caller independently. A self-contained product
// embeds the same sources in dependency order, so audit their concatenation.
export function checkPackage(dir:string,native:string,src:string,order:string[],runs:Run[]){
  const main=join(src,"main.rs"),commands:string[][]=[];
  for(const mode of ["jit","aot"]){
    const cmd=mode==="jit"?[process.execPath,cli]:[native];
    ok(dir,[...cmd,main,"--emit=ts,mir,llvm-ir,dep-info","--out-dir",mode]);
    ok(dir,[...cmd,src,"--emit=ts","--out-dir",mode+"/tree"]);
    const base=join(dir,mode,"main");
    const dep=readFileSync(base+".d","utf8");
    for(const name of order)expect(dep).toContain(join(src,name+".rs").replaceAll(" ","\\ "));
    commands.push([process.execPath,base+".ts"],[process.execPath,join(dir,mode,"tree/main.ts")]);
    if(clang){
      ok(dir,[clang,"-Wno-override-module",mode==="jit"?"-O0":"-O2",base+".ll","-lm","-o",base]);
      commands.push([base]);
    }
  }
  for(const file of ["main.ts","main.mir","main.ll",...order.map(name=>"tree/"+name+".ts")]){
    expect(readFileSync(join(dir,"jit",file)),file).toEqual(readFileSync(join(dir,"aot",file)));
  }
  const original=order.map(name=>readFileSync(join(src,name+".rs"),"utf8"));
  for(const [i,name] of order.entries()){
    const file=join(dir,"jit/tree",name+".ts");
    expect(fileSimilarity(file,original[i],readFileSync(file,"utf8")).rawScore,name).toBeGreaterThanOrEqual(.60);
    if(name!=="main"){
      const {causes,log}=auditProbe(dir,file,null);
      expect(causes,log).toBe(0);
    }
  }
  const bundle=join(dir,"jit/main.ts");
  expect(fileSimilarity(bundle,original.join("\n"),readFileSync(bundle,"utf8")).rawScore).toBeGreaterThanOrEqual(.60);
  for(const file of [bundle,join(dir,"jit/tree/main.ts")]){
    const {probe,causes,log}=buildProbe(dir,file,null);
    expect(causes,log).toBe(0);
    checkRuns(dir,[[probe]],runs);
  }
  checkRuns(dir,commands,runs);
}
