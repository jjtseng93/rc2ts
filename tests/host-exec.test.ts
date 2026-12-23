import {expect,test} from "bun:test";
import {chmodSync,mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {basename,dirname,join} from "node:path";
import {HostPath} from "../src/host-exec";
import {moduleIndex} from "../src/modules";
import {sourceOptions} from "../src/source-options";
import {hostCfg} from "../src/rust";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {auditProbe,buildProbe} from "./native-audit";

test("Unix command wrappers keep the complete active bodies with no native AOT causes",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-wrapper-")),root=join(import.meta.dir,"../compiler");
  try{
    const out=join(dir,"out"),outputs=new Map<string,string>();
    const {targets}=sourceOptions(["--compiler-targets"]);
    const index=moduleIndex(root,out,undefined,undefined,undefined,undefined,undefined,undefined,undefined,targets);
    for(const name of ["rustc-clif","rustdoc-clif"]){
      const file=join(root,"rustc_codegen_cranelift/scripts",name+".rs"),target=index.target(file);
      const rs=readFileSync(file,"utf8"),ts=translate(rs,target,index.resolver(file,target,()=>undefined,true));
      expect(similarity(rs,ts)).toBeGreaterThanOrEqual(.6);
      expect(ts).toContain("type CommandExt");
      expect(ts).toContain(".args(args).exec()");
      expect(ts).toContain('option_env("TOOLCHAIN_NAME")');
      expect(ts).toContain("args.length = 0");
      expect(ts).not.toContain(".spawn()");
      await Bun.write(target,ts);
      outputs.set(file,ts);
    }
    await index.writePaths(outputs);
    // With no build-time toolchain configuration, keep the original
    // option_env! checks intact. Exercise configured versions below.
    for(const file of outputs.keys()){
      const {causes,log}=auditProbe(dir,index.target(file),join(out,"tsconfig.json"));
      expect(causes,log).toBe(0);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

test("translated wrappers pass the exact upstream arguments to an isolated executable",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-clif-")),root=join(import.meta.dir,"../compiler");
  try{
    const capture=join(dir,"capture");
    await Bun.write(capture,"#!"+process.execPath+"\nconsole.log(JSON.stringify(Bun.argv.slice(2)));process.exit(23);\n");
    chmodSync(capture,0o700);
    const shim=process.platform==="android"&&process.env.LD_PRELOAD?{LD_PRELOAD:process.env.LD_PRELOAD}:{};
    const env={...shim,PATH:dir};
    const {targets}=sourceOptions(["--compiler-targets"]);
    for(const tool of ["rustc","rustdoc"]){
      const out=join(dir,tool+"-out");
      const options=new Map([[tool.toUpperCase(),"capture"],["BUILTIN_BACKEND","自訂🦀"]]);
      const index=moduleIndex(root,out,undefined,undefined,undefined,undefined,undefined,undefined,options,targets);
      const file=join(root,"rustc_codegen_cranelift/scripts/"+tool+"-clif.rs"),target=index.target(file);
      const rs=readFileSync(file,"utf8"),ts=translate(rs,target,index.resolver(file,target,()=>undefined,true));
      expect(ts).toContain('option_env("'+tool.toUpperCase()+'", "capture")');
      expect(similarity(rs,ts)).toBeGreaterThanOrEqual(.6);
      await Bun.write(target,ts);
      await index.writePaths(new Map([[file,ts]]));
      const {probe,causes,log}=buildProbe(dir,target,join(out,"tsconfig.json"));
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,target],[probe]]){
        const path=dirname(cmd[0]),sysroot=basename(path)==="bin"?dirname(path):path;
        for(const args of [[],["程式 1.rs","$HOME"],["--sysroot","路徑"],["--sysroot=路徑",""]]){
          const run=Bun.spawnSync([...cmd,...args],{cwd:dir,env});
          expect(run.exitCode,run.stderr.toString()).toBe(23);
          const flags=["-Cpanic=abort","-Zpanic-abort-tests","-Zcodegen-backend=自訂🦀"];
          if(!args[0]?.startsWith("--sysroot"))flags.push("--sysroot",sysroot);
          expect(JSON.parse(run.stdout.toString())).toEqual(args.length?[...flags,...args]:[]);
        }
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

const fixture=String.raw`
use std::env;
use std::ffi::OsString;
#[cfg(unix)]
use std::os::unix::process::CommandExt;
use std::process::Command;

fn main() {
    let exe = env::current_exe().unwrap();
    let mut dir = exe.parent().unwrap();
    if dir.file_name().unwrap().to_str().unwrap() == "sandbox-bin" {
        dir = dir.parent().unwrap();
    }
    let path = dir.join("lib").join(env::consts::DLL_PREFIX.to_string() + "測試🦀" + env::consts::DLL_SUFFIX);
    let input = env::args_os().skip(1).collect::<Vec<_>>();
    let mut entries = vec![];
    if cfg!(target_arch = "x86_64") {
        entries.push(OsString::from("x64"));
    } else {
        entries.push(OsString::from("arm64"));
    }
    if let Some(choice) = option_env!("LABEL") {
        entries.push(OsString::from(format!("label={choice}")));
    } else {
        let mut prefix = OsString::from("path=");
        prefix.push(path);
        entries.push(prefix);
    }
    if !input.iter().any(|item| item == "--quiet" || item.to_str().is_some_and(|s| s.starts_with("--quiet="))) {
        entries.push(OsString::from("visible"));
    }
    if input.is_empty() { entries.clear(); }
    entries.extend(input);
    let program = if let Some(p) = option_env!("SINK") {
        p
    } else {
        env::set_var("STATUS", option_env!("MESSAGE").expect("missing message"));
        "capture"
    };
    #[cfg(unix)]
    panic!("unable to execute: {}", Command::new(program).args(entries).exec());
    #[cfg(not(unix))]
    other_platform::run();
}
`;

test("entry calls execute only the fixture and preserve argv, configured values and exit status",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-exec-")),root=join(dir,"compiler"),out=join(dir,"out");
  try{
    await Bun.write(join(root,"controlled/Cargo.toml"),'[package]\nname="controlled"\nedition="2021"\n');
    const file=join(root,"controlled/src/main.rs"),capture=join(dir,"capture");
    await Bun.write(file,fixture);
    await Bun.write(capture,"#!"+process.execPath+"\n"+`
console.log(JSON.stringify([Bun.argv.slice(2), Bun.env.STATUS]));
process.exit(23);
`);
    chmodSync(capture,0o700);
    const shim=process.platform==="android"&&process.env.LD_PRELOAD?{LD_PRELOAD:process.env.LD_PRELOAD}:{};
    for(const arch of ["arm64","x64"]){
      const configured=new Map([["MESSAGE","設定🦀"]]);
      if(arch==="x64")configured.set("LABEL","🎈 自訂");
      const index=moduleIndex(root,out,hostCfg(arch),undefined,undefined,undefined,undefined,undefined,configured);
      const target=index.target(file),ts=translate(fixture,target,index.resolver(file,target,()=>undefined,true));
      expect(similarity(fixture,ts)).toBeGreaterThanOrEqual(.6);
      await Bun.write(target,ts);
      await index.writePaths(new Map([[file,ts]]));
      const {probe,causes,log}=buildProbe(dir,target,join(out,"tsconfig.json"));
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,target],[probe]]){
        const env={...shim,PATH:dir,LABEL:"ignored runtime label",SINK:"ignored",STATUS:"initial"};
        const suffix=process.platform==="darwin"?".dylib":".so";
        const expected=arch==="x64"?"label=🎈 自訂":"path="+join(dirname(cmd[0]),"lib","lib測試🦀"+suffix);
        const failed=Bun.spawnSync(cmd,{cwd:dir,env:{...env,PATH:join(dir,"missing")}});
        expect(failed.exitCode).not.toBe(0);
        expect(failed.stderr.toString()).toContain("unable to execute");
        for(const args of [[],["hello space","💚"],["--quiet"],["--quiet=yes","$HOME"]]){
          const run=Bun.spawnSync([...cmd,...args],{cwd:dir,env});
          expect(run.exitCode,run.stderr.toString()).toBe(23);
          const prefix=args[0]?.startsWith("--quiet")?[arch,expected]:[arch,expected,"visible"];
          expect(JSON.parse(run.stdout.toString())).toEqual([args.length?[...prefix,...args]:[],"設定🦀"]);
        }
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

test("Unix components and path joins preserve lexical path segments",()=>{
  const path=new HostPath("/tmp/🌟/./");
  expect(path.file_name().unwrap()).toBe("🌟");
  expect(path.parent().unwrap().text).toBe("/tmp");
  expect(path.join("sub").text).toBe("/tmp/🌟/./sub");
  expect(path.join("/absolute").text).toBe("/absolute");
  for(const [text,parent] of [["./",""],["./a","."],["..",""],["/a","/"],["///b","/"],
      ["a//b","a"],["/a/./b/","/a"],["a//b///c","a//b"],["a/../🦀","a/.."]]){
    expect(new HostPath(text).parent().unwrap().text).toBe(parent);
  }
  expect(()=>new HostPath("").parent().unwrap()).toThrow();
  expect(()=>new HostPath(".").file_name().unwrap()).toThrow();
  expect(()=>new HostPath("/").parent().unwrap()).toThrow();
  expect(()=>path.join("..").file_name().unwrap()).toThrow();
});
