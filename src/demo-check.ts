import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname,join} from "node:path";
import {demos} from "./demos";

function run(cmd:string[],cwd:string){
  const result=Bun.spawnSync(cmd,{cwd,stdin:"ignore"});
  if(result.exitCode!==0)
    throw Error(result.stderr.toString().trim()||cmd[0]+" exited with "+(result.signalCode??result.exitCode));
  return result.stdout;
}

function checkOutput(program:string[],cwd:string,args:string[],expected:string){
  const out=run([...program,...args],cwd);
  if(!out.equals(Buffer.from(expected+"\n")))
    throw Error("args "+JSON.stringify(args)+" expected "+JSON.stringify(expected+"\n")+", got "+JSON.stringify(out.toString()));
}

type Status="PASS"|"FAIL"|"SKIP";
export function checkDemos(entry:string,files:string[],clang:string|null,unavailable?:string){
  const work=mkdtempSync(join(tmpdir(),"rustc-demo-"));
  try{
    const jit=[process.execPath,entry];
    const native=join(work,process.platform==="win32"?"rustc.exe":"rustc");
    console.log("Bun "+Bun.version+"  "+process.platform+"/"+process.arch+"  Clang "+(clang??"missing"));
    if(!clang)console.error("SKIP LLVM execution: install Clang and a system linker");
    if(unavailable)console.error("SKIP Native AOT: "+unavailable);
    else run([...jit,"--build-aot"],work);
    let passed=0;
    const names=new Set([...files.map(f=>f.slice(0,-3)),...demos.keys()]);
    console.log("Example         JIT TS  JIT IR  AOT TS  AOT IR  TS/IR bytes");
    for(const name of names){
      const spec=demos.get(name);
      if(!spec||!files.includes(name+".rs")){
        console.error(name+" FAIL: missing "+(spec?"source file":"expected output"));
        continue;
      }
      const source=join(dirname(entry),"examples",name+".rs");
      const results:Status[]=[];
      const baseline=new Map<string,Buffer>();
      let equal=0;
      for(const [mode,cmd] of [["JIT",jit],["AOT",unavailable?null:[native]]] as const){
        const dir=join(work,mode);
        if(!cmd){results.push("SKIP","SKIP");continue;}
        try{
          run([...cmd,source,"--emit=ts,llvm-ir","--out-dir",dir],work);
        }catch(error){
          console.error(name+" "+mode+" emit:",error instanceof Error?error.message:error);
          results.push("FAIL","FAIL");
          continue;
        }
        for(const ext of ["ts","ll"]){
          const path=join(dir,name+"."+ext);
          try{
            const content=readFileSync(path);
            if(mode==="JIT")baseline.set(ext,content);
            else if(baseline.get(ext)?.equals(content))equal++;
            else console.error(name+"."+ext+" differs between JIT and AOT");
            let program:string[];
            if(ext==="ll"){
              if(!clang){results.push("SKIP");continue;}
              const bin=join(dir,name+(process.platform==="win32"?".exe":""));
              run([clang,"-Wno-override-module",path,"-lm","-o",bin],work);
              program=[bin];
            }else program=[process.execPath,path];
            checkOutput(program,dir,[],spec.output);
            checkOutput(program,dir,spec.args,spec.withArgs);
            results.push("PASS");
          }catch(error){
            results.push("FAIL");
            console.error(name+" "+mode+" ."+ext+":",error instanceof Error?error.message:error);
          }
        }
      }
      const bytes:Status=unavailable?"SKIP":equal===2?"PASS":"FAIL";
      console.log(name.padEnd(16)+results.map(x=>x.padEnd(8)).join("")+bytes);
      if(bytes==="PASS"&&results.every(x=>x==="PASS"))passed++;
    }
    console.log(passed+"/"+names.size+" demos passed (default and custom arguments)");
    return passed===names.size&&names.size>0;
  }finally{rmSync(work,{recursive:true,force:true});}
}
