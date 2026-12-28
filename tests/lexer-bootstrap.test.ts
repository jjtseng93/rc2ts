import {expect,test} from "bun:test";
import {cpSync,mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";

test("bootstrap the lexer with just translator sources and its Rust crates",()=>{
  const root=resolve(import.meta.dir,".."),cwd=mkdtempSync(join(tmpdir(),"rc2ts-bootstrap-"));
  try{
    for(const path of ["src","compiler/rustc_lexer","compiler/rustc_unicode"])
      cpSync(join(root,path),join(cwd,path),{recursive:true});
    const run=Bun.spawnSync([process.execPath,"src/lexer-fragment.ts"],{cwd});
    expect(run.exitCode,run.stderr.toString()).toBe(0);
    const generated="output/rustc_lexer/src/lib.ts";
    expect(readFileSync(join(cwd,generated),"utf8")).toBe(readFileSync(join(root,generated),"utf8"));
  }finally{rmSync(cwd,{recursive:true,force:true});}
},60000);
