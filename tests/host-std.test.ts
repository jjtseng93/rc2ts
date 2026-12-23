import {expect,test} from "bun:test";
import {chmodSync,mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {translate} from "../src/translate";
import {hostCfg,rustTokens} from "../src/rust";
import {hostModule} from "../src/host-module";
import {Command,String as RustString,str} from "../src/host-api";
import {similarity} from "../src/similarity";
import {buildProbe} from "./native-audit";

const base="rustc_codegen_cranelift/build_system";
const entry=`
import {get_host_tuple,get_default_sysroot,get_file_name,get_rustc_path,
  get_rustdoc_path,get_cargo_path,get_toolchain_name} from "./${base}/rustc_info";
import {rustflags_from_env,rustflags_to_cmd_env} from "./${base}/shared_utils";
import {std,Command,String} from "@rc2ts/host";
const fixture=std.env.var("RC2TS_HOST_FIXTURE");
if(fixture===undefined||fixture!==std.env.var("PATH")+"/rustup")throw Error("missing isolated command");
console.log(get_host_tuple(fixture),get_default_sysroot(fixture),get_file_name(fixture,"螃蟹🦀","lib"));
console.log(get_rustc_path(),get_rustdoc_path(),get_cargo_path(),get_toolchain_name());
const command=Command.new(fixture);
rustflags_to_cmd_env(command,"HOST_TEST",["🚀 反","", "👍"]);
console.log(String.from_utf8(command.output().unwrap().stdout).unwrap());
console.log(JSON.stringify([rustflags_from_env("RAW"),rustflags_from_env("ENCODED"),
  rustflags_from_env("EMPTY"),rustflags_from_env("ABSENT")]));
`;

test("std calls preserve command argv, child overrides and encoded flags in JIT and AOT",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-host-")),out=join(dir,"out");
  try{
    const root=join(import.meta.dir,"../compiler"),sources=new Map<string,string>();
    for(const arch of ["arm64","x64"]){
      const index=moduleIndex(root,out,hostCfg(arch));
      for(const name of ["shared_utils","rustc_info"]){
        const file=join(root,base,name+".rs"),target=index.target(file),rs=readFileSync(file,"utf8");
        const ts=translate(rs,target,index.resolver(file,target,()=>undefined,true));
        expect(similarity(rs,ts)).toBeGreaterThanOrEqual(.6);
        if(sources.has(file))expect(ts).toBe(sources.get(file)!);
        sources.set(file,ts);
        await Bun.write(target,ts);
      }
      await index.writePaths(sources);
    }
    const script=join(out,"entry.ts"),fixture=join(dir,"rustup");
    await Bun.write(script,entry);
    // PATH contains only this executable. Its interpreter is the Bun running
    // the test. No compiler, shell or package manager runs in the fixture.
    await Bun.write(fixture,"#!"+process.execPath+"\n"+String.raw`
if(Bun.argv.length>2)console.log(" \u0085"+Bun.argv.slice(2).join(" ")+" !\r\n ");
else console.log(JSON.stringify(Bun.env.CARGO_ENCODED_HOST_TEST));
`);
    chmodSync(fixture,0o700);
    // The nested process needs Termux's exec shim to launch the script
    // from app storage on Android. Keep PATH restricted to the fixture.
    const shim=process.platform==="android"&&process.env.LD_PRELOAD?{LD_PRELOAD:process.env.LD_PRELOAD}:{};
    const env={...shim,PATH:dir,RC2TS_HOST_FIXTURE:fixture,RUSTC:"fake-c-🦀",RUSTDOC:"fake-d-💚",CARGO:"fake-g",
      RAW:" \t龍  🌈  abc   ",CARGO_ENCODED_ENCODED:" \t💚 \x1f\x1f✎",CARGO_ENCODED_EMPTY:"",EMPTY:"x"};
    const {probe,causes,log}=buildProbe(dir,script,join(out,"tsconfig.json"));
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,script],[probe]]){
      const run=Bun.spawnSync(cmd,{cwd:dir,env});
      expect(run.exitCode,run.stderr.toString()).toBe(0);
      expect(run.stdout.toString()).toBe([
        "--print host-tuple ! --print sysroot ! --crate-name 螃蟹🦀 --crate-type lib --print file-names - !",
        "fake-c-🦀 fake-d-💚 fake-g show",JSON.stringify("🚀 反\x1f\x1f👍"),"",
        JSON.stringify([["龍","🌈","abc"],[" \t💚 ","","✎"],[],[]]),"",
      ].join("\n"));
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

test("std host text preserves Unicode scalar boundaries, BOM and strict UTF-8 errors",()=>{
  expect(str.trim("\u0085 🦀 \u0085")).toBe("🦀");
  expect(str.trim(" \uFEFF 🦀 \uFEFF ")).toBe("\uFEFF 🦀 \uFEFF");
  expect(str.split("🦀🍩","").collect()).toEqual(["","🦀","🍩",""]);
  expect(str.split_once("雨☔️😊☔️","☔️")).toEqual(["雨","😊☔️"]);
  expect(str.split_once("","x")).toBeNull();
  expect(()=>RustString.from_utf8(Uint8Array.of(0xed,0xa0,0x80)).unwrap()).toThrow();
  expect(RustString.from_utf8(new TextEncoder().encode("\uFEFF🦀")).unwrap()).toBe("\uFEFF🦀");
  expect(()=>Command.new("bad\0program").output().unwrap()).toThrow();
});

test("std calls follow aliases and reject mismatched symbols, arguments and side effects",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-host-scope-")),root=join(dir,"compiler"),file=join(root,"demo/src/lib.rs");
  const source=String.raw`
use std::env as environment;
use std::process::{Command as Child, Stdio as Stream};
use std::path::Path as Location;
// 使用者選定的 🧪
pub fn launch(tool: &Location, kind: &str) -> String {
    if let Ok(a) = environment::var(kind) {
        return a.trim().to_owned();
    }
    let bytes = Child::new(tool).stderr(Stream::inherit()).args(["--dry",kind]).output().unwrap().stdout;
    String::from_utf8(bytes).unwrap().trim().to_owned()
}
`;
  try{
    await Bun.write(join(root,"demo/Cargo.toml"),'[package]\nname="demo"\nedition="2024"\n');
    async function candidate(input:string){
      await Bun.write(file,input);
      const index=moduleIndex(root,join(dir,"out")),resolver=index.resolver(file,index.target(file),()=>undefined,true);
      return hostModule(rustTokens(input,"docs"),resolver.recordIndex!);
    }
    const ts=await candidate(source);
    expect(ts).toContain("Command as Child");
    expect(ts).toContain("environment.var(kind)");
    expect(ts).toContain("Child.new(tool).stderr(Stream.inherit())");
    expect(ts).toContain("// 使用者選定的 🧪");
    for(const [from,to] of [
      ["std::process","crate::process"],["environment::var","environment::var_os"],
      ["Child::new(tool)","Child::new(tool, tool)"],["Stream::inherit()","Stream::inherit(kind)"],
      ["kind: &str","kind: bool"],[".stdout",".unknown"],["if let Ok","if let Some"],
      [".output()",".other().output()"],["return a","record_usage(); return a"],
      ["fn launch","fn String"],
    ])expect(await candidate(source.replace(from,to))).toBeUndefined();
  }finally{rmSync(dir,{recursive:true,force:true});}
});
