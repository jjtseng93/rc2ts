import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {translationIndex} from "../src/main";
import {configuredItems,hostCfg,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {sourceOptions} from "../src/source-options";
import {translate} from "../src/translate";
import {unwindModule} from "../src/unwind-module";
import {buildProbe} from "./native-audit";

const caller=`import {halt_unwinding,resume_unwinding} from "./rustc_thread_pool/src/unwind";
const payload={message:"🐝蜂"};
const ok=halt_unwinding(()=>payload);
if(ok.unwrap()!==payload)throw Error("success identity");
const bad=halt_unwinding(()=>resume_unwinding(payload));
if(bad.unwrap_err()!==payload)throw Error("panic identity");
const again=halt_unwinding(()=>resume_unwinding("🚲"));
if(again.unwrap_err()!=="🚲")throw Error("UTF-8 panic");
console.log("caught");`;

test("thread result preserves panic payloads and emits a real process abort guard",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"unwind-")),root=join(import.meta.dir,"../compiler");
  try{
    const file=join(root,"rustc_thread_pool/src/unwind.rs"),source=readFileSync(file,"utf8");
    const opts=sourceOptions(["--compiler-targets","--library=../rust/library"]);
    for(const arch of ["arm64","x64"]){
      const out=join(dir,arch),cfg=hostCfg(arch),index=translationIndex(root,out,cfg,opts);
      const target=index.target(file),res=index.resolver(file,target,()=>undefined,true),scope=res.recordIndex!().scope;
      const ts=translate(source,target,res);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      expect(ts).toContain("std.process.abort();");
      const render=(rs:string)=>unwindModule(configuredItems(rustTokens(rs,"docs"),cfg).tokens,scope);
      for(const [old,next] of [
        ["use std::any","use other::any"],["F: FnOnce()","F: FnMut()"],["AssertUnwindSafe(func)","func"],
        ["resume_unwind(payload)","resume_unwind(42)"],["Any + Send","Any"],["::std::process","::other::process"],
        ["impl Drop for AbortIfPanic","impl Drop for Other"],["unexpected panic","bad {}"],
      ])expect(render(source.replace(old,next)),next).toBeUndefined();
      const renamed=render(source.replaceAll("AbortIfPanic","終止").replaceAll("halt_unwinding","攔截").replace("Rayon","執行緒🧵"));
      expect(renamed).toContain("class 終止 extends Drop<終止>");
      expect(renamed).toContain("執行緒🧵");
      await Bun.write(target,ts);
      await index.writePaths(new Map([[file,ts]]));
      const entry=join(out,"runner.ts");
      await Bun.write(entry,caller);
      for(const path of [target,entry]){
        const {probe,causes,log}=buildProbe(dir,path,join(out,"tsconfig.json"));
        if(causes)throw Error(log);
        if(path===entry)for(const cmd of [[process.execPath,entry],[probe]]){
          const run=Bun.spawnSync(cmd,{cwd:out});
          if(run.exitCode!==0)throw Error(run.stderr.toString());
          expect(run.stdout.toString()).toBe("caught\n");
        }
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},180_000);
