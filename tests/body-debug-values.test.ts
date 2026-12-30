import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {bodyModule} from "../src/body-emitter";
import {hostCfg,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {Debug} from "../src/std-debug-values";
import {IoError} from "../src/std-io-values";
import {OsStr,Path} from "../src/std-path-values";
import {Iter} from "../src/std-iter";
import {collectionLibrary} from "./hash-package";
import {auditProbe,buildProbe} from "./native-audit";

const commands=readFileSync(join(import.meta.dir,"../compiler/rustc_codegen_gcc/build_system/src/utils.rs"),"utf8");
const source=`use std::collections::HashMap;
use std::ffi::OsStr;
use std::fmt::Debug;
use std::path::Path;
use std::process::{Command, ExitStatus, Output};
`+commands.slice(commands.indexOf("pub(crate) fn get_command_inner"),commands.indexOf("pub fn run_command_with_output"));

async function fixture(dir:string,arch:string,code:string){
  const library=await collectionLibrary(dir,`
pub mod ffi { pub struct OsStr; }
pub mod path { pub struct Path; }
pub mod process { pub struct Command; pub struct Output; pub struct ExitStatus; }
pub mod fmt { pub trait Debug {} }
pub mod io { pub struct Error; pub type Result<T> = core::result::Result<T,Error>; }
`);
  const base=join(dir,"sample"),out=join(dir,"out",arch),file=join(base,"src/client.rs");
  await Bun.write(join(base,"Cargo.toml"),'[package]\nname="sample"\nedition="2024"\n');
  await Bun.write(join(base,"src/lib.rs"),"pub mod client; pub mod utils;");
  await Bun.write(join(base,"src/utils.rs"),commands);
  await Bun.write(file,code);
  const idx=moduleIndex(base,out,hostCfg(arch,"linux"),new Map(),library);
  const target=idx.target(file);
  function emit(){
    const r=idx.resolver(file,target,()=>undefined,true);
    return bodyModule(rustTokens(code,true),r.recordIndex!(),r);
  }
  return {idx,target,file,out,emit};
}

test("native Debug preserves Rust quoting and the Option and I/O tags",()=>{
  expect(Debug.value('a\n"b"')).toBe('"a\\n\\"b\\""');
  expect(Debug.value(Path.new("🌲"))).toBe('"🌲"');
  expect(Debug.list([OsStr.new("\\"),OsStr.new("\t")])).toBe('["\\\\", "\\t"]');
  expect(Debug.option(null)).toBe("None");
  expect(Debug.option(false)).toBe("Some(false)");
  expect(Debug.option(0)).toBe("Some(0)");
  expect(Debug.value(IoError.other("bad\ninput"))).toBe('Custom { kind: Other, error: "bad\\ninput" }');
  const calls:number[]=[];
  const staged=Iter.slice([1,2,3]).map(x=>{calls.push(x);if(x===2)throw Error("stop");return x;});
  expect(calls).toEqual([]);
  expect(()=>staged.collect()).toThrow("stop");
  expect(calls).toEqual([1,2]);
});

test("native Debug bounds validate actual Rust representations and aliases",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-debug-bounds-"));
  try{
    const head='use std::fmt::Debug as Show; fn fmt<D:Show>(d:D)->String{format!("{d:?}")} ';
    const code=(await fixture(dir,"arm64",head+'pub fn f()->String{fmt("ok")}')).emit();
    expect(code).toContain('import { Debug as Show }');
    expect(code).toContain("D extends Show");
    expect(code).toContain("Show.value(d)");
    for(const bad of [
      head+"pub fn f()->String{fmt('x')}",
      head+'pub fn f(x:f32)->String{fmt(x)}',
      head+'pub fn f(x:Option<i32>)->String{fmt(x)}',
      'pub fn f(x:Option<Option<i32>>)->String{format!("{x:?}")}',
      'pub fn f(x:char)->String{format!("{x:?}")}',
      'pub fn f(x:&str)->String{format!("{missing:?}")}',
      'trait Debug {} pub fn f<T:Debug>(x:T)->String{format!("{x:?}")}',
    ])expect((await fixture(dir,"arm64",bad)).emit,bad).toThrow();
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test("the actual projected command runner reports status, streams, cwd and spawn errors",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-debug-command-"));
  const code=`use std::path::Path;
use crate::utils::run_command;
pub fn run(input:&[&dyn AsRef<std::ffi::OsStr>], cwd:Option<&Path>)->Result<std::process::Output,String>{
    run_command(input,cwd)
}`;
  try{
    for(const arch of ["arm64","x64"]){
      const {idx,target,file,out,emit}=await fixture(dir,arch,code);
      const ts=emit();
      await Bun.write(target,ts);
      await idx.writePaths(new Map([[file,ts]]));
      const config=join(out,"tsconfig.json"),entry=join(out,"main.ts");
      const projected=join(out,"src/utils.fn.run_command.ts");
      const child=readFileSync(projected,"utf8");
      expect(child).toContain("function command_error<D extends Debug>");
      expect(child).not.toContain("function exec_command(");
      expect(similarity(source,child)).toBeGreaterThanOrEqual(.6);
      await Bun.write(entry,`
import {run} from "./src/client";
import {Path} from "@rc2ts/path-values";
const bin=${JSON.stringify(process.execPath)};
const ok=run([bin,"-e","process.stdout.write('hello')"],null);
if(ok.ok)console.log(ok.value.status.success(),ok.value.stdout.length);
const failed=run([bin,"-e","process.stdout.write('🦀');process.stderr.write('debug');process.exit(7)"],Path.new("."));
if(!failed.ok)console.log(failed.error);
const absent=run(["./rc2ts-no-file"],null);
if(!absent.ok)console.log(absent.error);
`);
      const audit=auditProbe(dir,projected,config);
      expect(audit.causes,audit.log).toBe(0);
      const build=buildProbe(dir,entry,config);
      expect(build.causes,build.log).toBe(0);
      for(const args of [[process.execPath,entry],[build.probe]]){
        const result=Bun.spawnSync(args,{cwd:out});
        const stdout=result.stdout.toString();
        expect(result.exitCode,result.stderr.toString()).toBe(0);
        expect(stdout).toStartWith("true 5\n");
        expect(stdout).toContain(" (running in folder `.`) exited with status Some(7)");
        expect(stdout).toContain("\n==== STDOUT ====\n🦀\n==== STDERR ====\ndebug\n");
        expect(stdout).toContain("Command `./rc2ts-no-file` failed to run: Os { code: 2, kind: NotFound, message:");
        expect(result.stderr.toString()).toContain('", "-e", "process.stdout.write(');
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},30000);
