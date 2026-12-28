import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {translate} from "../src/translate";
import {expect,test} from "bun:test";
import {chmodSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {BytePath,lines,split} from "../src/host-tool";
import {similarity} from "../src/similarity";
import {buildProbe} from "./native-audit";
import {OSVersion,add_version_to_llvm_target} from "../output/rustc_codegen_ssa/src/back/apple.command";

const root=resolve(import.meta.dir,"..");
const source="rustc_codegen_ssa/src/back/apple/tests";

test("target components preserve Unicode, reject unexpected versions and extra components",()=>{
  const rs=readFileSync(join(root,"compiler",source+".rs"),"utf8");
  const ts=readFileSync(join(root,"output",source+".ts"),"utf8");
  expect(similarity(rs,ts)).toBeGreaterThanOrEqual(.6);
  const v=OSVersion.new(1,2,0);
  expect(add_version_to_llvm_target("甲-乙-🍏-丙",v)).toBe("甲-乙-🍏1.2.0-丙");
  expect(()=>add_version_to_llvm_target("host-v",v)).toThrow("have os");
  expect(()=>add_version_to_llvm_target("a-v-os10",v)).toThrow("already be versioned");
  expect(()=>add_version_to_llvm_target("a-v-os-env-extra",v)).toThrow("too many");
  const parts=split("🍏","");
  expect(parts.next().value).toBe("");
  expect(parts.next().value).toBe("🍏");
  expect(lines("x\r\n\n🍏\r").filter(()=>true)).toEqual(["x","","🍏\r"]);
});

test("Unix command paths compare complete byte components without resolving ..",async()=>{
  const base=BytePath.from(Uint8Array.of(255)),file=base.join("a//./β");
  expect(Array.from(file.raw())).toEqual([255,47,97,47,47,46,47,206,178]);
  expect(file.starts_with(base.join("a/β"))).toBeTrue();
  expect(file.starts_with(BytePath.from(Uint8Array.of(254)))).toBeFalse();
  expect(base.join("ab").starts_with(base.join("a"))).toBeFalse();
  expect(base.join("a/../b").starts_with(base.join("b"))).toBeFalse();
  expect(base.join("/abs").starts_with(base)).toBeFalse();
  expect(await base.join("\0").exists()).toBeFalse();
});

test("cfg-ignored command tests stay callable using PATH-controlled tools, JIT and Native",()=>{
  const tmp=mkdtempSync(join(tmpdir(),"rc2ts-tools-"));
  try{
    const sh=Bun.which("sh")!;
    const command=(name:string,body:string)=>{
      const file=join(tmp,name);
      writeFileSync(file,"#!"+sh+"\nset -eu\n"+body+"\n");
      chmodSync(file,0o700);
    };
    const dev=join(tmp,"開發 🍏"),sdk=join(dev,"🎯 SDK");
    mkdirSync(sdk,{recursive:true});
    const settings=join(sdk,"SDKSettings.plist");
    writeFileSync(settings,"");
    command("xcode-select",'[ "$*" = "--print-path" ] || exit 2\nprintf "%s\\n" "$DEV"');
    command("xcrun",String.raw`
case "$*" in
  "--sdk macosx --show-sdk-path")
    printf '%s\r\n' 'Writing error result bundle' 'Requested but did not find extension point with identifier' >&2 ;;
  "--verbose --sdk macosx --show-sdk-path")
    printf '%s\n' 'xcrun: note: lookup resolved' >&2 ;;
  "--sdk invalid --show-sdk-path")
    printf '%s\n' 'error: SDK "invalid" cannot be located' "xcrun: error: unable to lookup item 'Path' in SDK 'invalid'" >&2
    exit 1 ;;
  *) exit 2 ;;
esac
printf '%s\n' "$SDKROOT"`);
    const env={...Bun.env,PATH:tmp,DEV:dev,SDKROOT:sdk};
    for(const entry of ["output/"+source+".ts","tests/tool-command-aot.ts"]){
      const built=buildProbe(tmp,entry);
      expect(built.causes,built.log.slice(-1200)).toBe(0);
      for(const cmd of [[process.execPath,"--tsconfig-override=output/tsconfig.json",entry],[built.probe]]){
        const direct=entry.startsWith("output/");
        const run=Bun.spawnSync(cmd,{cwd:root,env:direct?{...env,PATH:""}:env});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe("");
        if(!direct){
          const bad=Bun.spawnSync(cmd,{cwd:root,env:{...env,DEV:dev+"x"}});
          expect(bad.exitCode).not.toBe(0);
        }
      }
    }
  }finally{rmSync(tmp,{recursive:true,force:true});}
},60000);

test("command providers, error constructors and ignored tests must all resolve",async()=>{
  const tmp=mkdtempSync(join(tmpdir(),"rc2ts-tool-providers-"));
  const read=(file:string)=>readFileSync(join(root,file),"utf8");
  const suite=read("compiler/"+source+".rs"),provider=read("compiler/rustc_codegen_ssa/src/back/apple.rs");
  try{
    const src=join(tmp,"src"),out=join(tmp,"out"),sys=join(tmp,"sys");
    const dir=join(src,"sample/src"),file=join(dir,"back/tool/tests.rs");
    const dirs:string[]=[];
    for(const crate of ["core","std","sample","rustc_target","tracing","itertools"]){
      const registry=["tracing","itertools"].includes(crate);
      const base=registry?join(tmp,crate+"-1.0.0"):join(["core","std"].includes(crate)?sys:src,crate);
      if(registry)dirs.push(base);
      const deps=crate==="sample"?'[dependencies]\ntracing="1"\nitertools="1"\nrustc_target={path="../rustc_target"}\n':"";
      await Bun.write(join(base,"Cargo.toml"),'[package]\nname="'+crate+'"\nversion="1.0.0"\nedition="2024"\n'+deps);
    }
    await Bun.write(join(sys,"core/src/lib.rs"),"pub mod io { pub mod error { pub struct Error; } }");
    await Bun.write(join(sys,"std/src/lib.rs"),`
      pub mod io {pub use core::io::error::Error;}
      pub mod env {pub fn var_os() {}}
      pub mod process {pub struct Command;}
      pub mod path {pub struct PathBuf;}
      pub mod ffi {pub mod os_str {pub struct OsString;} pub use os_str::OsString;}
      pub mod os {pub mod unix {pub mod ffi {pub mod os_str {pub trait OsStringExt {}} pub use os_str::OsStringExt;}}}`);
    await Bun.write(join(dirs[0],"src/lib.rs"),"#[macro_export] macro_rules! debug { () => {} }");
    await Bun.write(join(dirs[1],"src/lib.rs"),"pub trait Itertools {}");
    await Bun.write(join(dir,"lib.rs"),"mod diagnostics;mod back {mod tool;}");
    const errors=read("compiler/rustc_codegen_ssa/src/diagnostics.rs");
    const first=errors.lastIndexOf("#[derive",errors.indexOf("enum XcrunError"));
    await Bun.write(join(dir,"diagnostics.rs"),errors.slice(first,errors.indexOf("\n}",first)+2));
    const target=join(src,"rustc_target/src/spec/apple.rs");
    await Bun.write(join(src,"rustc_target/src/lib.rs"),"pub mod spec {pub mod apple;}");
    await Bun.write(target,read("compiler/rustc_target/src/spec/base/apple/mod.rs"));
    const version=read("output/rustc_target/src/spec/base/apple/mod.ts");
    async function build(api=provider,cases=suite,arch="arm64",imports=dirs){
      await Bun.write(join(dir,"back/tool.rs"),api);
      await Bun.write(file,cases);
      const flags=hostCfg(arch);flags.add("test");
      const idx=moduleIndex(src,out,flags,new Map(),sys,imports),dest=idx.target(file);
      return translate(cases,dest,idx.resolver(file,dest,p=>p===target?version:undefined,true));
    }
    for(const arch of ["arm64","x64"]){
      const ts=await build(provider,suite,arch);
      expect(ts.replace("../tool.command","../apple.command")).toBe(
        read("output/"+source+".ts").replace(/^\/\/ Generated by rc2ts\.\n/,""));
    }
    const rename=(s:string)=>s.replaceAll("xcrun_show_sdk_path","find_sdk").replaceAll("lookup_sdk","check_sdk");
    expect(await build(rename(provider),rename(suite))).toContain("check_sdk_verbose");
    await expect(build(provider,suite,"x64",[])).rejects.toThrow();
    for(const body of [provider.replace("std::process::Command","crate::fake::Command"),
      provider.replace("stdout.pop()","stdout.clear()"),provider.replace("::FailedInvoking","::Unknown")])
      await expect(build(body)).rejects.toThrow();
    for(const cases of [suite.replace("super::*","crate::*"),suite.replace("10, 14","10, 300"),
      suite.replace('stderr.contains','stderr.strip_prefix')])
      await expect(build(provider,cases)).rejects.toThrow();
  }finally{rmSync(tmp,{recursive:true,force:true});}
},30000);
