import {expect,test} from "bun:test";
import {mkdtempSync,readdirSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {demos} from "../src/demos";

const entry=join(import.meta.dir,"../rustc.ts");

test("demo-check tests the installed CLI and leaves the caller's binary untouched",async()=>{
  const cwd=mkdtempSync(join(tmpdir(),"demo check 🦀 "));
  try{
    const name=process.platform==="win32"?"rustc.exe":"rustc";
    await Bun.write(join(cwd,name),"existing rustc");
    const run=Bun.spawnSync([process.execPath,entry,"--demo-check"],{cwd});
    const rows=run.stdout.toString().split("\n");
    const clang=Bun.which("clang")??Bun.which("clang-19");
    if(clang){
      expect(run.exitCode,run.stderr.toString()+"\n"+run.stdout.toString()).toBe(0);
      expect(run.stdout.toString()).toContain(demos.size+"/"+demos.size+" demos passed");
    }else{
      expect(run.stderr.toString()).toContain("SKIP LLVM execution");
      expect(run.exitCode).toBe(1);
    }
    for(const demo of demos.keys()){
      const row=rows.find(text=>text.startsWith(demo+" "));
      const ir=clang?"PASS":"SKIP";
      expect(row?.trim().split(/\s+/)).toEqual([demo,"PASS",ir,"PASS",ir,"PASS"]);
    }
    expect(readdirSync(cwd)).toEqual([name]);
    expect(await Bun.file(join(cwd,name)).text()).toBe("existing rustc");
  }finally{rmSync(cwd,{recursive:true,force:true});}
},300000);
