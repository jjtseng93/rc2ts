import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {auditProbe} from "./native-audit";

const root=join(import.meta.dir,"..");
const clang=Bun.which("clang")??Bun.which("clang-19");
const input="\uFEFFfoo\r\n\u0085\t\n　// foo\n零\0foo👩🏽‍💻\r";
const long="x".repeat(16384)+"foo🦀";
const cases=[
  {data:input,grep:"1:\uFEFFfoo\n3:　// foo\n4:零\0foo👩🏽‍💻\r\n",
   bat:"1 | \uFEFFfoo\n2 | \u0085\t\n3 | 　// foo\n4 | 零\0foo👩🏽‍💻\r\n",
   tokei:"code: 2, comments: 1, blank: 1\n",wc:"4 4 45 23\n"},
  {data:"",grep:"",bat:"",tokei:"code: 0, comments: 0, blank: 0\n",wc:"0 0 0 0\n"},
  {data:"\n"+long+"\r\n",grep:"2:"+long+"\n",bat:"1 | \n2 | "+long+"\n",
   tokei:"code: 1, comments: 0, blank: 1\n",wc:"2 1 16394 16391\n"},
];
function ok(cmd:string[],cwd:string){
  const p=Bun.spawnSync(cmd,{cwd,timeout:60_000});
  expect(p.exitCode,p.stderr.toString()).toBe(0);
  return p.stdout.toString()+p.stderr.toString();
}
for(const tool of ["grep","bat","tokei","wc"] as const){
  test(tool+" reads the same UTF-8 bytes in TS, native Bun AOT and LLVM",async()=>{
    const dir=mkdtempSync(join(tmpdir(),"file tools "));
    try{
      const entry=join(root,"examples",tool+".rs"),ts=join(dir,tool+".ts"),bin=join(dir,tool);
      ok([process.execPath,join(root,"rustc.ts"),entry,"--emit=ts,llvm-ir","--out-dir",dir],dir);
      const {causes,log}=auditProbe(dir,ts,null);
      const probe=join(dir,process.platform==="win32"?"probe.exe":"probe");
      expect(causes,log).toBe(0);
      const report=ok([process.execPath,"compile","--no-script","--aot","--explain=guards",ts,"--outfile",probe],dir);
      expect(report).toContain("No type guard can fail");
      const programs=[[process.execPath,ts],[probe]];
      if(clang){
        ok([clang,"-O2","-Wno-override-module",tool+".ll","-lm","-o",bin],dir);
        programs.push([bin]);
      }
      const path="文字 🦀.txt",args=tool==="grep"?["foo",path]:[path];
      for(const sample of cases){
        await Bun.write(join(dir,path),sample.data);
        for(const cmd of programs){
          const p=Bun.spawnSync([...cmd,...args],{cwd:dir,timeout:5000});
          expect(p.exitCode,p.stderr.toString()).toBe(0);
          expect(p.stderr.byteLength).toBe(0);
          expect(p.stdout).toEqual(Buffer.from(sample[tool]));
        }
      }
      await Bun.write(join(dir,path),Uint8Array.of(0xff));
      for(const cmd of programs){
        const p=Bun.spawnSync([...cmd,...args],{cwd:dir,timeout:5000});
        expect(p.exitCode).toBe(101);
        expect(p.stdout.byteLength).toBe(0);
        expect(p.stderr.toString()).toContain("stream did not contain valid UTF-8");
      }
    }finally{rmSync(dir,{recursive:true,force:true});}
  },120_000);
}
