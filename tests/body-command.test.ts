import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {bodyModule} from "../src/body-emitter";
import {hostCfg,rustTokens} from "../src/rust";
import {Iter} from "../src/std-iter";
import {collectionLibrary} from "./hash-package";
import {Command} from "../src/std-process-values";
import {OsStr} from "../src/std-path-values";
import {auditProbe,buildProbe} from "./native-audit";

const root=join(import.meta.dir,"../compiler");
const source=readFileSync(join(root,"rustc_codegen_gcc/build_system/src/utils.rs"),"utf8");
const command=source.slice(source.indexOf("pub(crate) fn get_command_inner"),source.indexOf("pub(crate) fn check_exit_status"));
async function fixture(dir:string,arch:string,code:string,lib?:string){
  const base=join(dir,"sample"),out=join(dir,"out",arch),file=join(base,"src/lib.rs");
  await Bun.write(join(base,"Cargo.toml"),'[package]\nname="sample"\nedition="2024"\n');
  await Bun.write(file,code);
  const idx=moduleIndex(base,out,hostCfg(arch,"linux"),new Map(),lib);
  const target=idx.target(file);
  function emit(){
    const r=idx.resolver(file,target,()=>undefined,true);
    return bodyModule(rustTokens(code,true),r.recordIndex!(),r);
  }
  return {idx,target,file,out,emit};
}

test("consume argument and environment iterators exactly once in Rust order",()=>{
  const values=["one","last"],calls:string[]=[];
  const pairs=new Iter(values).map((value):[string,string]=>{
    calls.push(value);
    return ["RC2TS_CMD",value];
  });
  const command=Command.new(process.execPath).env_clear();
  command.envs([["RC2TS_CMD","old"]]).envs_iter(pairs);
  expect(calls).toEqual(values);
  expect(pairs.next()).toBeNull();
  const os=new Iter([["OS","資料"]]).map(([k,v]):[OsStr,OsStr]=>[OsStr.new(k),OsStr.new(v)]);
  command.envs_os(os);
  const args=new Iter(["-e","process.stdout.write(process.env.RC2TS_CMD+':'+process.env.OS+':'+process.argv.at(-1))","🦀"]);
  command.args_iter(args);
  expect(args.len()).toBe(0);
  const output=command.output().unwrap();
  expect(output.status.success()).toBe(true);
  expect(new TextDecoder().decode(Uint8Array.from(output.stdout))).toBe("last:資料:🦀");
});

test("require plain argument items and pairs rather than arbitrary borrowed collections",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-command-type-"));
  const imports="use std::process::Command;";
  try{
    for(const code of [
      'fn f(c:&mut Command){c.envs([("K",0)]);}',
      'fn f(c:&mut Command){c.envs(["K"]);}',
      'fn f(c:&mut Command){c.envs(&[("K","V")]);}',
      'fn f(c:&mut Command){c.envs([("K","V")].iter());}',
      'fn f(c:&mut Command){c.args([false].iter());}',
      'fn f(c:&Command){c.envs([("K","V")]);}',
    ])expect((await fixture(dir,"arm64",imports+code)).emit,code).toThrow();
    const code='fn f(c:&mut Command){c.envs([("K","V")]).args(["hello"].iter());}';
    expect((await fixture(dir,"arm64",imports+code)).emit()).toContain(".args_iter(");
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test(
  "the compiler command builder maps borrowed standard HashMap entries into a local Bun child",async()=>{
    const dir=mkdtempSync(join(tmpdir(),"rc2ts-command-mapped-"));
    const code=`
use std::collections::{HashMap,BTreeMap};
use std::ffi::OsStr;
use std::path::Path;
use std::process::{Command,Output};
use std::io;
`+command+`
pub fn local(bin:&Path)->io::Result<Output>{
    let mut env: HashMap<String,String> = HashMap::new();
    env.insert("RC2TS_MSG".to_string(), "資料".to_string());
    let cmd:&[&dyn AsRef<OsStr>]=&[&bin,&"-e",&"process.stdout.write(process.env.RC2TS_MSG);"];
    get_command_inner(cmd,Some(Path::new(".")),Some(&env)).output()
}
pub fn stdout(child:&Output)->String { String::from_utf8_lossy(&child.stdout).into_owned() }
pub fn ordered(bin:&Path)->io::Result<Output>{
    let mut vars=BTreeMap::new();
    vars.insert("RC2TS_MSG","🦀");
    Command::new(bin).envs(&vars).arg("-e").arg("process.stdout.write(process.env.RC2TS_MSG);").output()
}
`;
    try{
      // Only the standard source identities are needed for resolution.
      // All operations below still use the real native runtime and child.
      const library=await collectionLibrary(dir,`
pub mod ffi { pub struct OsStr; }
pub mod path { pub struct Path; }
pub mod process { pub struct Command; pub struct Output; }
pub mod io { pub struct Error; pub type Result<T> = core::result::Result<T,Error>; }
`);
      for(const arch of ["arm64","x64"]){
        const {idx,target,file,out,emit}=await fixture(dir,arch,code,library);
        const ts=emit();
        expect(ts).toContain("const [cmd, ...args] = input;");
        expect(ts).toContain(".envs_iter(");
        await Bun.write(target,ts);
        await idx.writePaths(new Map([[file,ts]]));
        const config=join(out,"tsconfig.json"),entry=join(out,"main.ts");
        await Bun.write(entry,`
import {local,ordered,stdout} from "./src/lib";
import {Path} from "@rc2ts/path-values";
import {env} from "@rc2ts/io-values";
const result=local(Path.new(env.var("RC2TS_EXECUTABLE").unwrap()));
if(result.ok)console.log(result.value.status.success(),stdout(result.value));
const other=ordered(Path.new(env.var("RC2TS_EXECUTABLE").unwrap()));
if(other.ok)console.log(other.value.status.success(),stdout(other.value));
`);
        const audit=auditProbe(dir,target,config);
        expect(audit.causes,audit.log).toBe(0);
        const build=buildProbe(dir,entry,config);
        expect(build.causes,build.log).toBe(0);
        for(const args of [[process.execPath,entry],[build.probe]]){
          const result=Bun.spawnSync(args,{cwd:out,env:{...process.env,RC2TS_EXECUTABLE:process.execPath}});
          expect(result.exitCode,result.stderr.toString()).toBe(0);
          expect(result.stdout.toString()).toBe("true 資料\ntrue 🦀\n");
        }
      }
    }finally{rmSync(dir,{recursive:true,force:true});}
  },90000);
