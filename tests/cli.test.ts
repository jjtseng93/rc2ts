import {expect,test} from "bun:test";
import {mkdtempSync,readdirSync,renameSync,rmSync,symlinkSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import pkg from "../package.json";
import {compileRust} from "../src/rustc";

const entry=resolve(import.meta.dir,"..",pkg.bin.rustc);
const input=resolve(import.meta.dir,"../examples/hello.rs");
const fixture=()=>mkdtempSync(join(tmpdir(),"rustc-cli-"));
function run(cwd:string,args:string[],stdin="",success=true){
  const result=Bun.spawnSync([process.execPath,entry,...args],{cwd,stdin:Buffer.from(stdin)});
  if(success && result.exitCode)throw Error(result.stderr.toString());
  expect(result.exitCode===0).toBe(success);
  return (success?result.stdout:result.stderr).toString();
}

test("root bin renders the packaged README and information flags outside the repository",async()=>{
  const cwd=fixture();
  try{
    expect(entry).toBe(resolve(import.meta.dir,"../rustc.ts"));
    const readme=await Bun.file(resolve(import.meta.dir,"../README.md")).text();
    const rendered=Bun.markdown?.ansi?.(readme,{hyperlinks:true})??readme;
    expect(run(cwd,["--readme"])).toBe(rendered.endsWith("\n")?rendered:rendered+"\n");
    expect(run(cwd,["--docs"])).toBe(run(cwd,["--readme"]));
    expect(run(cwd,["--help"])).toContain("--emit");
    expect(run(cwd,["-h"])).toBe(run(cwd,[]));
    for(const flag of ["-V","--version"]){
      const version=run(cwd,[flag]);
      for(const value of [pkg.name,pkg.version,Bun.version,process.platform+"/"+process.arch])expect(version).toContain(value);
    }
    expect(run(cwd,["-vV"])).toContain("host: "+run(cwd,["--print=host-tuple"]).trim());
    expect(run(cwd,["--explain","E0004"])).toContain("match expression");
  }finally{rmSync(cwd,{recursive:true,force:true});}
},20000);

test("TS, MIR and LLVM outputs dispatch independently and allow stdout",async()=>{
  const cwd=fixture();
  try{
    const ir=await compileRust(input)+"\n";
    expect(run(cwd,[input,"--emit=llvm-ir=-"])).toBe(ir);
    expect(run(cwd,["--emit","llvm-ir","-o","-","-"],await Bun.file(input).text())).toBe(ir);
    expect(run(cwd,[input,"--emit=ts=-"])).toBe(await Bun.file(resolve(import.meta.dir,"../examples/hello.ts")).text());
    run(cwd,[input,"--emit=ts,llvm-ir","--emit","mir,dep-info,metadata","--out-dir","artifacts"]);
    const output=(file:string)=>Bun.file(join(cwd,"artifacts",file));
    expect(await output("hello.ll").text()).toBe(ir);
    expect(await output("hello.ts").text()).toContain("console.log");
    expect(await output("hello.mir").text()).toContain("_print(move _3)");
    expect(await output("hello.d").text()).toContain(input);
    expect(await output("libhello.rmeta").exists()).toBeTrue();
    expect(run(cwd,["--print=crate-name","foo-bar.rs"])).toBe("foo_bar\n");
    expect(run(cwd,[input,"--crate-name","changed","--print","file-names"])).toStartWith("changed");
    expect(run(cwd,["--emit=bogus",input],"",false)).toContain("unknown emission");
    expect(run(cwd,["--emit=llvm-ir","--arch=x64",input],"",false)).toContain("--emit=ts");
    const src=join(cwd,"original.rs");
    await Bun.write(src,"fn main() {}");
    symlinkSync(src,join(cwd,"alias.ll"));
    expect(run(cwd,[src,"--emit=llvm-ir","-o","alias.ll"],"",false)).toContain("overwrite");
    expect(await Bun.file(src).text()).toBe("fn main() {}");
  }finally{rmSync(cwd,{recursive:true,force:true});}
},20000);

test("TS mode accepts compiler trees and mirrors paths",async()=>{
  const cwd=fixture();
  try{
    await Bun.write(join(cwd,"compiler/app/src/main.rs"),'fn main(){println!("verify the mirrored compiler directory structure");}');
    run(cwd,["compiler/","--emit=ts","--arch=x64","--out-dir","output"]);
    expect(await Bun.file(join(cwd,"output/app/src/main.ts")).text()).toContain("console.log");
  }finally{rmSync(cwd,{recursive:true,force:true});}
});

test.skipIf(!Bun.which("clang") && !Bun.which("clang-19"))("default link, codegen flags, target selection and multiple native outputs",async()=>{
  const cwd=fixture();
  try{
    expect(run(cwd,[input])).toBe("");
    const hello=Bun.spawnSync([join(cwd,"hello")]);
    expect(hello.exitCode).toBe(0);
    expect(hello.stdout.toString()).toBe("Hello, world!\n");
    run(cwd,[input,"-O","--edition=2024","--crate-type=bin","--emit=obj,asm,llvm-bc","-Cextra-filename=-opt"]);
    for(const ext of ["o","s","bc"])expect(Bun.file(join(cwd,"hello-opt."+ext)).size).toBeGreaterThan(0);
    for(const arch of ["x86_64","aarch64"]){
      const ir=run(cwd,[input,"--target",arch+"-unknown-linux-gnu","--emit=llvm-ir","-o","-"]);
      expect(ir).toContain('target triple = "'+arch);
    }
  }finally{rmSync(cwd,{recursive:true,force:true});}
},20000);

test("Native AOT builds a relocatable rustc in cwd with embedded docs",async()=>{
  const cwd=fixture(),other=fixture();
  try{
    expect(run(cwd,["--help"])).toContain("--build-aot");
    expect(run(cwd,["--build-aot",input],"",false)).toContain("alone");
    run(cwd,["--build-aot"]);
    const name=process.platform==="win32"?"rustc.exe":"rustc";
    expect(readdirSync(cwd)).toEqual([name]);
    const bin=join(other,name);
    renameSync(join(cwd,name),bin);
    const native=(...args:string[])=>{
      const result=Bun.spawnSync([bin,...args],{cwd:other,env:{...process.env,PATH:""}});
      if(result.exitCode!==0)throw Error(result.stderr.toString());
      return result.stdout.toString();
    };
    expect(native("--version")).toBe(run(cwd,["--version"]));
    expect(native("--readme")).toBe(run(cwd,["--readme"]));
    expect(native("--explain","E0004")).toBe(run(cwd,["--explain","E0004"]));
    expect(native("--help")).not.toContain("--build-aot");
    await Bun.write(join(other,"hello.rs"),await Bun.file(input).text());
    expect(native("hello.rs","--emit=llvm-ir=-")).toBe(await compileRust(input)+"\n");
    expect(native("hello.rs","--emit=ts=-")).toBe(run(cwd,[input,"--emit=ts=-"]));
    if(Bun.which("clang") || Bun.which("clang-19")){
      expect(Bun.spawnSync([bin,"hello.rs"],{cwd:other}).exitCode).toBe(0);
      expect(Bun.spawnSync([join(other,"hello")]).stdout.toString()).toBe("Hello, world!\n");
    }
  }finally{
    rmSync(cwd,{recursive:true,force:true});
    rmSync(other,{recursive:true,force:true});
  }
},60000);
