import {expect} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {translate} from "../src/translate";
import {compileRust} from "../src/rustc";

const clang=Bun.which("clang")??Bun.which("clang-19");
export async function execute(source:string,expected:string,args:string[]=[]){
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-data-"));
  try {
    const rs=join(dir,"input.rs"),ts=join(dir,"input.ts");
    await Bun.write(rs,source);
    await Bun.write(ts,translate(source));
    const js=Bun.spawnSync([process.execPath,ts,...args],{cwd:dir,timeout:3000});
    expect(js.exitCode).toBe(0);
    expect(js.stdout.toString()).toBe(expected);
    const ir=await compileRust(rs);
    if(clang){
      const build=Bun.spawnSync([clang,"-x","ir","-","-Wno-override-module","-o","prog"],{cwd:dir,stdin:Buffer.from(ir)});
      if(build.exitCode)throw Error(build.stderr.toString());
      const run=Bun.spawnSync([join(dir,"prog"),...args],{cwd:dir,timeout:3000});
      expect(run.exitCode).toBe(0);
      expect(run.stdout.toString()).toBe(expected);
    }
    return ir;
  }finally{rmSync(dir,{recursive:true,force:true});}
}
