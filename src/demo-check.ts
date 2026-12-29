import {mkdtempSync,readFileSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname,join} from "node:path";
import {parseDemo,type DemoCase} from "./demos";

function run(cmd:string[],cwd:string){
  const result=Bun.spawnSync(cmd,{cwd,stdin:"ignore"});
  if(result.exitCode!==0)
    throw Error(result.stderr.toString().trim()||cmd[0]+" exited with "+(result.signalCode??result.exitCode));
  return result.stdout;
}

function checkOutput(program:string[],dir:string,test?:DemoCase,reference?:Buffer){
  // No paths are taken from metadata. Isolate the fixture from all binaries.
  const cwd=mkdtempSync(join(dir,"case-"));
  const args=test?.args.map(arg=>arg==="$file"?"input.txt":arg)??[];
  if(test?.input!==undefined)writeFileSync(join(cwd,"input.txt"),test.input,{flag:"wx"});
  const out=run([...program,...args],cwd);
  const expected=test?Buffer.from(test.stdout):reference;
  if(expected&&!out.equals(expected))
    throw Error("args "+JSON.stringify(args)+" expected "+JSON.stringify(expected.toString())+", got "+JSON.stringify(out.toString()));
  return out;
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
    console.log("Example         JIT TS  JIT IR  AOT TS  AOT IR  TS/IR bytes");
    for(const file of files){
      const name=file.slice(0,-3);
      const source=join(dirname(entry),"examples",file);
      let spec;
      try{spec=parseDemo(readFileSync(source,"utf8"));}
      catch(error){
        console.error(name+" FAIL:",error instanceof Error?error.message:error);
        continue;
      }
      if(!spec)console.log("NOTE "+name+": 交叉比對輸出（無獨立期望值）");
      let reference:Buffer|undefined;
      const results:Status[]=[];
      const baseline=new Map<string,Buffer>();
      let equal=0;
      for(const [mode,cmd] of [["JIT",jit],["AOT",unavailable?null:[native]]] as const){
        const dir=mkdtempSync(join(work,mode+"-"));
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
            if(spec){for(const test of spec.cases)checkOutput(program,dir,test);}
            else reference=checkOutput(program,dir,undefined,reference);
            results.push("PASS");
          }catch(error){
            results.push("FAIL");
            console.error(name+" "+mode+" ."+ext+":",error instanceof Error?error.message:error);
          }
        }
      }
      const bytes:Status=unavailable?"SKIP":equal===2?"PASS":"FAIL";
      console.log(name.padEnd(15)+" "+results.map(x=>x.padEnd(8)).join("")+bytes);
      if(bytes==="PASS"&&results.every(x=>x==="PASS"))passed++;
    }
    console.log(passed+"/"+files.length+" demos passed");
    return passed===files.length&&files.length>0;
  }finally{rmSync(work,{recursive:true,force:true});}
}
