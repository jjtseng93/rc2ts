import {expect,test} from "bun:test";
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {bodyModule} from "../src/body-emitter";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {IoKind} from "../src/std-io-values";
import {Path,OsString} from "../src/std-path-values";
import {Command,Stdio} from "../src/std-process-values";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";

function fixture(dir:string,source:string,arch="arm64",os="linux"){
  const base=join(dir,"sample"),src=join(base,"src"),out=join(dir,"out",arch);
  mkdirSync(src,{recursive:true});
  writeFileSync(join(base,"Cargo.toml"),'[package]\nname="sample"\nedition="2024"\n');
  const file=join(src,"lib.rs");
  writeFileSync(file,source);
  const idx=moduleIndex(base,out,hostCfg(arch,os)),target=idx.target(file);
  const resolver=idx.resolver(file,target,()=>undefined,true);
  const ts=bodyModule(rustTokens(source,true),resolver.recordIndex!(),resolver);
  return {idx,out,file,target,ts};
}
test("spawn errors, nonzero exits, signal termination and output streams remain distinct",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-process-"));
  try{
    const bin=process.execPath,missing=Command.new(join(dir,"absent"));
    expect(missing.output().is_err_and(e=>e.kind()===IoKind.NotFound)).toBe(true);
    const failure=missing.status();
    if(failure.ok)throw Error("missing executable launched");
    expect(failure.error.kind()).toBe(IoKind.NotFound);
    expect(failure.error.raw_os_error()).toBe(2);
    expect(Command.new(bin).current_dir(join(dir,"absent")).output().is_err()).toBe(true);
    const invalid=Command.new(bin).current_dir(dir+"\0extra").args(["-e","process.exit(0)"]);
    expect(invalid.output().is_err_and(e=>e.kind()===IoKind.InvalidInput)).toBe(true);
    const status=invalid.status();
    expect(!status.ok&&status.error.kind()===IoKind.InvalidInput).toBe(true);
    expect(Command.new(bin).arg("bad\0arg").output().is_err_and(e=>e.kind()===IoKind.InvalidInput)).toBe(true);
    expect(Command.new(bin).env("K","bad\0value").output().is_err_and(e=>e.kind()===IoKind.InvalidInput)).toBe(true);
    const child=Command.new(Path.new(bin)).args(["-e",`
      process.stdout.write(JSON.stringify([process.cwd(),process.env.RC2TS_MSG,process.env.RC2TS_REMOVED,Bun.argv.at(-1)]));
      process.stderr.write(new Uint8Array([0xff,0x00,0xc0]));
      process.exit(9);`]).arg(OsString.from("literal $HOME 🦀"));
    expect(child.get_program().to_str()).toBe(bin);
    expect(child.get_current_dir()).toBeNull();
    child.env("RC2TS_REMOVED","no").env_clear().env("RC2TS_MSG","界").current_dir(dir);
    expect(child.get_current_dir()?.to_str()).toBe(dir);
    const result=child.stdin(Stdio.piped()).stdout(Stdio.piped()).output().unwrap();
    expect(result.status.success()).toBe(false);
    expect(result.status.code()).toBe(9);
    expect(result.stderr).toEqual([0xff,0x00,0xc0]);
    expect(JSON.parse(Buffer.from(result.stdout).toString())).toEqual([dir,"界",null,"literal $HOME 🦀"]);
    const quiet=child.env_remove("RC2TS_MSG").stderr(Stdio.null()).output().expect("capture failed");
    expect(JSON.parse(Buffer.from(quiet.stdout).toString())).toEqual([dir,null,null,"literal $HOME 🦀"]);
    expect(quiet.stderr).toEqual([]);
    expect(child.stdout(Stdio.null()).output().unwrap().stdout).toEqual([]);
    const signalled=Command.new(bin).args(["-e",'process.kill(process.pid,"SIGTERM")']).output().unwrap();
    expect(signalled.status.success()).toBe(false);
    expect(signalled.status.code()).toBeNull();
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test("command calls require canonical process symbols, mutable receivers and valid argument types",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-process-types-"));
  try{
    const imports="use std::process::{Command,Stdio,Output};";
    for(const code of [
      'fn bad(){ Command::new(3); }',
      'fn bad(){ Command::new("x").args([true]); }',
      'fn bad(){ Command::new("x").arg(false); }',
      'fn bad(){ Command::new("x").env("K",2); }',
      'fn bad(){ Command::new("x").env_clear(2); }',
      'fn bad(){ Command::new("x").stdout("inherit"); }',
      'fn bad(){ Command::new("x").stderr(Stdio::null(false)); }',
      'fn bad(){ let c=Command::new("x"); c.arg("a"); }',
      'fn bad(c:&Command){ c.current_dir("d"); }',
      'fn bad(c:&Command){ c.output(); }',
      'fn bad(c:&mut Command)->Output { c.output() }',
      'fn bad(o:&Output)->bool { o.status }',
      'fn bad(o:Output)->String { o.stdout }',
      'fn bad(o:&Output)->bool { o.success() }',
      'fn bad(c:&mut Command)->Result<Output,String> { c.output().map_err(|_| 0) }',
      'fn bad(c:&mut Command)->Result<Output,bool> { c.output().map_err(|e:bool| e) }',
    ])expect(()=>fixture(dir,imports+code),code).toThrow();
    const own="struct Command(bool); fn ok(c:&Command)->bool {c.0}";
    expect(fixture(dir,own).ts).not.toContain("@rc2ts/process-values");
    expect(()=>fixture(dir,"struct Command(bool); fn bad(c:&mut Command) { c.output(); }")).toThrow();
    expect(()=>fixture(dir,imports+'fn bad(){ Command::new("x"); }',"x64","windows")).toThrow();
    const alias=fixture(dir,`
use std::process::{Command as Child,Stdio as Stream,ExitStatus as Status};
use std::ffi::OsStr;
use std::path::Path;
fn configure(c:&mut Child) { c.stdin(Stream::null()).stdout(Stream::piped()).env_clear(); }
fn program(c:&Child)->&OsStr { c.get_program() }
fn dir(c:&Child)->Option<&Path> { c.get_current_dir() }
fn status(c:&mut Child)->Status { c.status().unwrap() }
`).ts;
    expect(alias).toContain("Command as Child");
    expect(alias).toContain("Stdio as Stream");
    expect(alias).toContain("ExitStatus as Status");
    expect(alias).toContain("c.stdin(Stream.null()).stdout(Stream.piped()).env_clear()");
  }finally{rmSync(dir,{recursive:true,force:true});}
});

// Include the compiler's actual benchmark command builder. The test only
// inspects the builder, and executes the current Bun against local scripts.
const bench=readFileSync(join(import.meta.dir,"../compiler/rustc_codegen_cranelift/build_system/bench.rs"),"utf8");
const builder=bench.slice(bench.indexOf("#[must_use]\nfn hyperfine_command("));
const source=`
use std::path::Path;
use std::process::{Command, Output, ExitStatus, Stdio};
use std::io;

pub fn run(bin:&Path, message:&str) -> io::Result<Output> {
    let mut command = Command::new(bin);
    command.arg("-e");
    command.arg("process.stdout.write(process.env.RC2TS_MSG);process.stderr.write('err');process.exit(9)");
    command.env("RC2TS_MSG", message);
    command.output()
}
pub fn check(bin:&Path) -> io::Result<ExitStatus> {
    Command::new(bin).args(["-e", "process.exit(0)"]).status()
}
pub fn bad(bin:&Path) -> bool {
    Command::new(bin).output().is_err_and(|e| e.kind()==io::ErrorKind::NotFound)
}
pub fn success(child:&Output) -> bool { child.status.success() }
pub fn code(child:&Output) -> Option<i32> { child.status.code() }
pub fn stdout(child:Output) -> Vec<u8> { child.stdout }
pub fn stderr(child:Output) -> Vec<u8> { child.stderr }
pub fn once(bin:&Path) -> bool {
    Command::new(bin).stderr(Stdio::inherit()).args(["-e","process.exit(0)"]).output().unwrap().status.success()
}

`+builder.replace("fn hyperfine_command","pub fn hyperfine_command");
const runner=`
import {Path} from "@rc2ts/path-values";
import {run,check,bad,success,code,stdout,stderr,once,hyperfine_command} from "./lib";
import {env} from "@rc2ts/io-values";
const bin=Path.new(env.var("RC2TS_EXECUTABLE").unwrap());
const child=run(bin,"🦀");
if(child.ok)console.log(success(child.value),code(child.value),stderr(child.value).length,stdout(child.value).length);
const status=check(bin);
console.log(status.ok&&status.value.success(),bad(Path.new("./rc2ts-nonexistent")),once(bin));
console.log(hyperfine_command(1n,4n,"prepare",[["name","test"]],Path.new("./test.txt")).get_program().display());
`;
test("mixed path, I/O and process calls retain argv, environment and raw bytes in JIT and native",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-process-native-"));
  try{
    for(const arch of ["arm64","x64"]){
      const {idx,out,file,target,ts}=fixture(dir,source,arch);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      expect(ts).toContain("Command.new(bin)");
      expect(ts).toContain("bench.arg(");
      expect(ts).toContain('from "@rc2ts/process-values"');
      await Bun.write(target,ts);
      await idx.writePaths(new Map([[file,ts]]));
      const config=join(out,"tsconfig.json"),entry=join(out,"src/main.ts");
      await Bun.write(entry,runner);
      const audit=auditProbe(dir,target,config);
      expect(audit.causes,audit.log).toBe(0);
      const {probe,causes,log}=buildProbe(dir,entry,config);
      expect(causes,log).toBe(0);
      const env={...process.env,RC2TS_EXECUTABLE:process.execPath};
      for(const cmd of [[process.execPath,entry],[probe]]){
        const run=Bun.spawnSync(cmd,{cwd:out,env});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe("false 9 3 4\ntrue true true\nhyperfine\n");
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);

test("a native map_err and ? keep the command output distinct from a vector of paths",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-process-files-"));
  try{
    const todo=readFileSync(join(import.meta.dir,"../compiler/rustc_codegen_gcc/build_system/src/todo.rs"),"utf8");
    const code=`
use std::path::{Path,PathBuf};
use std::ffi::OsStr;
use std::process::Command;
`+todo.slice(todo.indexOf("const EXTENSIONS"),todo.indexOf("pub(crate) fn run")).replaceAll("\nfn ","\npub fn ");
    // Both versions run this local Bun child in place of invoking git.
    const bin=join(dir,"bin"),empty=join(dir,"empty");
    mkdirSync(bin);
    mkdirSync(empty);
    writeFileSync(join(bin,"git"),"#!"+process.execPath+"\n"+`
if(process.argv.slice(2).join(" ")!=="ls-files -z")throw Error("unexpected arguments");
if(process.env.RC2TS_FAIL==="yes"){
  process.stderr.write(Uint8Array.of(255));
  process.exit(7);
}
process.stdout.write("main.rs\\0資料.md\\0other.bin\\0last\\0");
`,{mode:0o700});
    for(const arch of ["arm64","x64"]){
      const {idx,out,file,target,ts}=fixture(dir,code,arch);
      expect(ts).toContain(".output().map_err(");
      expect(ts).toContain("ext.eq(OsStr.new(e))");
      await Bun.write(target,ts);
      await idx.writePaths(new Map([[file,ts]]));
      const config=join(out,"tsconfig.json"),entry=join(out,"src/main.ts");
      await Bun.write(entry,`
import {has_supported_extension,list_tracked_files} from "./lib";
const result=list_tracked_files();
if(result.ok)for(const p of result.value) console.log(p.text,has_supported_extension(p));
else console.log(result.error);
`);
      const audit=auditProbe(dir,target,config);
      expect(audit.causes,audit.log).toBe(0);
      const {probe,causes,log}=buildProbe(dir,entry,config);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,entry],[probe]]){
        for(const [path,fail,expected] of [
          [bin,"no","main.rs true\n資料.md true\nother.bin false\nlast false\n"],
          [bin,"yes","`git ls-files` failed: �\n"],
          [empty,"no","Failed to run `git ls-files`: No such file or directory (os error 2)\n"],
        ]){
          const run=Bun.spawnSync(cmd,{cwd:out,env:{...process.env,PATH:path,RC2TS_FAIL:fail}});
          expect(run.exitCode,run.stderr.toString()).toBe(0);
          expect(run.stdout.toString()).toBe(expected);
        }
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);
