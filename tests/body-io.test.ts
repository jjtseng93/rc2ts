import {expect,test} from "bun:test";
import {mkdtempSync,mkdirSync,chmodSync,writeFileSync,symlinkSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {bodyModule} from "../src/body-emitter";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {fs,io,env,IoKind,IoError} from "../src/std-io-values";
import {Path,PathBuf,OsString} from "../src/std-path-values";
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
test("I/O preserves bytes, distinguishes malformed input and retains OS error numbers",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-io-read-"));
  try{
    const p=Path.new(join(dir,"file")),sub=PathBuf.from(dir).join("sub"),link=join(dir,"link");
    const absent=fs.read(p);
    if(absent.ok)throw Error("unexpected file");
    expect(absent.error.kind()).toBe(IoKind.NotFound);
    expect(absent.error.raw_os_error()).toBe(2);
    expect(absent.error.to_string()).toContain("os error 2");
    expect(fs.exists(p).unwrap()).toBe(false);
    expect(fs.read_to_string(dir).is_err_and(e=>e.kind()===IoKind.IsADirectory)).toBe(true);
    expect(fs.exists(dir+"\0").is_err_and(e=>e.kind()===IoKind.InvalidInput)).toBe(true);
    expect(fs.create_dir(sub).is_ok()).toBe(true);
    expect(fs.create_dir(sub).is_err_and(e=>e.kind()===IoKind.AlreadyExists)).toBe(true);
    expect(fs.remove_dir(sub).is_ok()).toBe(true);
    writeFileSync(p.text,"\ufeff界🦀�");
    expect(fs.read_to_string(p).expect("file")).toBe("\ufeff界🦀�");
    expect(fs.read(p).unwrap()).toEqual(Array.from(new TextEncoder().encode("\ufeff界🦀�")));
    const old=fs.metadata(p).unwrap();
    writeFileSync(p.text,Uint8Array.of(0xf0,0x9f));
    expect(fs.read(p).unwrap()).toEqual([0xf0,0x9f]);
    const broken=fs.read_to_string(p);
    if(broken.ok)throw Error("invalid bytes accepted");
    expect(broken.error.kind()).toBe(IoKind.InvalidData);
    expect(broken.error.raw_os_error()).toBeNull();
    expect(()=>broken.expect("read failed")).toThrow("read failed");
    expect(()=>broken.unwrap()).toThrow("valid UTF-8");
    expect(broken.unwrap_or_else(e=>e.to_string())).toContain("valid UTF-8");
    expect(old.len()).toBe(13n);
    expect(fs.metadata(p).unwrap().len()).toBe(2n);
    expect(fs.exists(p).unwrap()).toBe(true);
    symlinkSync(p.text,link);
    expect(fs.metadata(link).unwrap().is_file()).toBe(true);
    expect(fs.symlink_metadata(link).unwrap().is_file()).toBe(false);
    chmodSync(p.text,0o444);
    expect(fs.metadata(p).unwrap().permissions().readonly()).toBe(true);
    expect(fs.remove_file(p).unwrap()).toBeUndefined();
    expect(fs.exists(link).unwrap()).toBe(false);
    expect(fs.remove_file(link).is_ok()).toBe(true);
    expect(io.Error.new(io.ErrorKind.InvalidInput,"bad").to_string()).toBe("bad");
    expect(IoError.other("bad").kind()).toBe(IoKind.Other);
    expect(IoError.system(Object.assign(new Error("denied"),{code:"EACCES",errno:-13})).kind()).toBe(IoKind.PermissionDenied);
    expect(env.var("x=y").is_err()).toBe(true);
    expect(env.var_os(OsString.from("x=y"))).toBeNull();
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test("only canonical I/O definitions and supported arguments are accepted",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-io-errors-"));
  try{
    const imports="use std::{io,fs,env};";
    for(const code of [
      "fn bad()->io::Result<()> { fs::read(\"x\") }",
      "fn bad()->io::Result<Vec<u8>> { fs::read(false) }",
      "fn bad()->io::Result<String> { fs::read_to_string() }",
      "fn bad()->io::Result<bool> { fs::exists(1) }",
      "fn bad()->io::Result<(), String> { Ok(()) }",
      "fn bad()->io::Error { io::Error::new(false,\"bad\") }",
      "fn bad()->io::Error { io::Error::new(io::ErrorKind::Unknown,\"bad\") }",
      "fn bad()->io::Error { io::Error::new(io::ErrorKind::Other,7) }",
      "fn bad(e:&io::Error)->bool { e.kind()==false }",
      "fn bad(e:&io::Error)->bool { e.kind()<io::ErrorKind::Other }",
      "fn bad()->String { env::var_os(\"X\").unwrap() }",
      "fn bad()->String { env::var(\"X\").expect(false) }",
      "fn bad()->String { fs::read_to_string(\"a\").unwrap_or_else(|_| false) }",
      "fn bad()->String { fs::read_to_string(\"a\").expect::<String>(\"err\") }",
      "fn bad()->bool { fs::metadata(\"a\").unwrap().readonly() }",
    ])expect(()=>fixture(dir,imports+code),code).toThrow();
    const local="struct Error(bool); fn flag(e:&Error)->bool { e.0 }";
    expect(fixture(dir,local).ts).not.toContain("@rc2ts/io-values");
    expect(()=>fixture(dir,"struct Error(bool); fn bad(e:&Error)->bool { e.kind() }")).toThrow();
    expect(()=>fixture(dir,imports+"fn f()->bool{env::var(\"name\").is_ok()}","x64","windows")).toThrow();
    const alias=fixture(dir,`
use std::fs::read_to_string as load;
use std::io::{Error as Failure,ErrorKind as Kind,Result as Checked};
fn read(file:&str)->Checked<String>{load(file)}
fn flag(e:&Failure)->bool{e.kind()==Kind::NotFound}
`).ts;
    expect(alias).toContain("read_to_string as load");
    expect(alias).toContain("type IoResult as Checked");
    expect(alias).toContain("e.kind() === Kind.NotFound");
  }finally{rmSync(dir,{recursive:true,force:true});}
});

const source=`
use std::fs as std_fs;
use std::env;
use std::io;
use std::path::{Path, PathBuf};
use std::ffi::OsString;

pub fn safe_remove_file(p: &Path) -> io::Result<()> {
    match std_fs::remove_file(p) {
        Err(err) if err.kind() == io::ErrorKind::NotFound => Ok(()),
        result => result,
    }
}
pub fn read_text(path: &Path) -> io::Result<String> { std_fs::read_to_string(path) }
pub fn read_bytes(path: &Path) -> io::Result<Vec<u8>> { std_fs::read(path) }
pub fn try_read_text(path: &Path) -> io::Result<String> {
    let content = std_fs::read_to_string(path)?;
    Ok(content)
}
pub fn read_error(path: &Path) -> String {
    std_fs::read_to_string(path).unwrap_or_else(|e| format!("read error: {e}"))
}
pub fn typed(path: &Path) -> bool {
    std_fs::read_to_string(path).is_err_and(|e| e.kind() == io::ErrorKind::InvalidData)
}
pub fn load(path: &Path) -> String { std_fs::read_to_string(path).expect("missing") }
pub fn bytes(path: &Path) -> Vec<u8> { std_fs::read(path).unwrap() }
pub fn size(path: &Path) -> u64 { std_fs::metadata(path).unwrap().len() }
pub fn readonly(path: &Path) -> bool { path.metadata().unwrap().permissions().readonly() }
pub fn current_directory() -> io::Result<PathBuf> { env::current_dir() }
pub fn tmp() -> PathBuf { env::temp_dir() }
pub fn variable(key: &str) -> Result<String, env::VarError> { env::var(key) }
pub fn raw(key: &str) -> Option<OsString> { env::var_os(key) }
pub fn env_text(key: &str) -> String { env::var(key).unwrap_or_default() }
pub fn custom() -> io::Error { io::Error::new(io::ErrorKind::InvalidInput, "bad input") }
pub fn blocked(error: &io::Error) -> bool {
    match error.kind() {
        io::ErrorKind::PermissionDenied => true,
        _ => false,
    }
}
pub fn forwarded(p:&Path)->String { read_text(p).expect("missing forwarded file") }
pub fn invalid(p:&Path)->bool { p.try_exists().is_err() }
`;
const runner=`
import {Path} from "@rc2ts/path-values";
import {io} from "@rc2ts/io-values";
import {safe_remove_file,read_text,read_bytes,try_read_text,read_error,typed,load,bytes,size,readonly,
  current_directory,tmp,variable,raw,env_text,custom,blocked,forwarded,invalid} from "./lib";
const missing=Path.new("absent"),file=Path.new("data"),broken=Path.new("broken"),dir=Path.new(".");
console.log(safe_remove_file(missing).ok,safe_remove_file(dir).ok,read_text(missing).ok,read_bytes(file).ok,try_read_text(file).ok);
console.log(read_error(missing),typed(broken),load(file),bytes(file).length,size(file),readonly(file));
console.log(current_directory().ok,tmp().is_absolute(),variable("RC2TS_ABSENT").ok,raw("RC2TS_WORD")?.text,env_text("RC2TS_WORD"));
console.log(custom().to_string(),blocked(io.Error.new(io.ErrorKind.PermissionDenied,"bad")),forwarded(file),invalid(Path.new("a\\0b")));
console.log(safe_remove_file(file).ok,try_read_text(file).ok);
`;
test("an I/O error guard consumes only NotFound and propagates other errors in both backends",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-io-native-"));
  try{
    for(const arch of ["arm64","x64"]){
      const {idx,out,file,target,ts}=fixture(dir,source,arch);
      expect(ts).toContain("fs as std_fs");
      expect(ts).toContain("err.kind() === io.ErrorKind.NotFound");
      expect(ts).toContain('std_fs.read_to_string(path).expect("missing")');
      await Bun.write(target,ts);
      await idx.writePaths(new Map([[file,ts]]));
      const config=join(out,"tsconfig.json"),entry=join(out,"src/main.ts");
      await Bun.write(entry,runner);
      const audit=auditProbe(dir,target,config);
      expect(audit.causes,audit.log).toBe(0);
      const {probe,causes,log}=buildProbe(dir,entry,config);
      expect(causes,log).toBe(0);
      const environment:Record<string,string|undefined>={...process.env,TMPDIR:dir,RC2TS_WORD:"資料"};
      delete environment.RC2TS_ABSENT;
      for(const cmd of [[process.execPath,entry],[probe]]){
        writeFileSync(join(out,"data"),"🦀");
        writeFileSync(join(out,"broken"),Uint8Array.of(0xff));
        const run=Bun.spawnSync(cmd,{cwd:out,env:environment});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe(
          "true false false true true\nread error: No such file or directory (os error 2) true 🦀 4 4n false\n"+
          "true true false 資料 資料\nbad input true 🦀 true\ntrue false\n");
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);
