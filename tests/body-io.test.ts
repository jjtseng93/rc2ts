import {expect,test} from "bun:test";
import {mkdtempSync,mkdirSync,chmodSync,writeFileSync,symlinkSync,linkSync,rmSync} from "node:fs";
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

test("filesystem writes preserve byte contents, symlink boundaries and syscall failures",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-io-files-"));
  try{
    const top=PathBuf.from(dir),nest=top.join("child/nested"),file=nest.join("data"),copy=top.join("copied");
    expect(fs.create_dir_all("").is_ok()).toBe(true);
    expect(fs.create_dir_all(nest).is_ok()).toBe(true);
    expect(fs.create_dir_all(nest).is_ok()).toBe(true);
    expect(fs.write(file,[0xfe,0,0x80]).is_ok()).toBe(true);
    expect(fs.read(file).unwrap()).toEqual([0xfe,0,0x80]);
    expect(fs.create_dir_all(file).is_err_and(e=>e.kind()===IoKind.AlreadyExists)).toBe(true);
    expect(fs.create_dir_all(file.join("sub")).is_err_and(e=>e.kind()===IoKind.NotADirectory)).toBe(true);
    expect(fs.remove_dir_all(file).is_err_and(e=>e.kind()===IoKind.NotADirectory)).toBe(true);
    expect(fs.copy(file,copy).unwrap()).toBe(3n);
    expect(fs.copy(nest,copy).is_err_and(e=>e.kind()===IoKind.InvalidInput)).toBe(true);
    expect(fs.read(copy).unwrap()).toEqual([0xfe,0,0x80]);
    const link=top.join("link"),bad=top.join("invalid");
    symlinkSync("child/nested",link.text);
    expect(fs.read_link(link).unwrap().text).toBe("child/nested");
    expect(fs.canonicalize(link.join("..")).unwrap().text).toBe(fs.canonicalize(top.join("child")).unwrap().text);
    expect(fs.canonicalize("").is_err_and(e=>e.kind()===IoKind.NotFound)).toBe(true);
    expect(fs.symlink_metadata(link).unwrap().file_type().is_symlink()).toBe(true);
    expect(fs.metadata(link).unwrap().file_type().is_dir()).toBe(true);
    symlinkSync(Buffer.from([0x80]),bad.text);
    expect(fs.read_link(bad).is_err_and(e=>e.kind()===IoKind.InvalidData)).toBe(true);
    for(const path of [link.text+"/",link.text+"/.",link.text+"///",nest.text+"/.",nest.text+"/.."]){
      expect(fs.remove_dir_all(path).is_err_and(e=>e.kind()===IoKind.InvalidInput)).toBe(true);
      expect(fs.symlink_metadata(link).unwrap().file_type().is_symlink()).toBe(true);
      expect(fs.read(file).unwrap()).toEqual([0xfe,0,0x80]);
    }
    expect(fs.remove_dir_all(file.text+"/").is_err_and(e=>e.kind()===IoKind.NotADirectory)).toBe(true);
    expect(fs.remove_dir_all(link).is_ok()).toBe(true);
    expect(fs.read(file).unwrap()).toEqual([0xfe,0,0x80]);
    for(const result of [fs.write(dir+"/bad\0","x"),fs.rename(file,dir+"/bad\0"),fs.read_link(dir+"/bad\0")])
      expect(result.is_err_and(e=>e.kind()===IoKind.InvalidInput)).toBe(true);
    expect(fs.rename(nest.join("missing"),copy).is_err_and(e=>e.raw_os_error()===2)).toBe(true);
    expect(fs.hard_link(file,copy).is_err_and(e=>e.kind()===IoKind.AlreadyExists)).toBe(true);
    symlinkSync(copy.text,nest.join("inside").text);
    expect(fs.remove_dir_all(top.join("child").text+"///").is_ok()).toBe(true);
    expect(fs.read(copy).unwrap()).toEqual([0xfe,0,0x80]);
    expect(fs.remove_dir_all(top.join("child")).is_err_and(e=>e.kind()===IoKind.NotFound)).toBe(true);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test("standard filesystem calls require paths, byte buffers and the right arity",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-io-types-"));
  try{
    const imports="use std::{io,fs};use std::path::Path;";
    for(const code of [
      "fn bad(p:&Path){fs::write(p, false);}",
      "fn bad(p:&Path){fs::write(p, vec![256]);}",
      "fn bad(p:&Path){fs::write(p, &[1i32]);}",
      "fn bad(p:&Path,v:&[u16]){fs::write(p,v);}",
      "fn bad(p:&Path){fs::write(p,p);}",
      "fn bad(p:&Path){fs::rename(p);}",
      "fn bad(p:&Path){fs::hard_link(p,1);}",
      "fn bad(p:&Path){fs::copy(p,1);}",
      "fn bad(p:&Path)->io::Result<()> {fs::copy(p,p)}",
      "fn bad(p:&Path){fs::create_dir_all(p,p);}",
      "fn bad(p:&Path){fs::remove_dir_all(3);}",
      "fn bad(p:&Path){p.canonicalize(p);}",
      "fn bad(p:&Path){p.read_link(p);}",
      "fn bad(p:&Path){p.metadata().unwrap().file_type().len();}",
      "fn bad(p:&Path)->bool { p==false }",
    ])expect(()=>fixture(dir,imports+code),code).toThrow();
    const aliases=fixture(dir,`
use std::fs::{write as save, FileType as Kind};
fn write_to_file(path:&str){save(path,b"data").unwrap();}
fn link(kind:Kind)->bool{kind.is_symlink()}
`);
    expect(aliases.ts).toContain("write as save");
    expect(aliases.ts).toContain("FileType as Kind");
  }finally{rmSync(dir,{recursive:true,force:true});}
});

const mutations=String.raw`
use std::fs;
use std::io;
use std::path::{Path,PathBuf};

pub fn create_dir_all(path: &Path) -> io::Result<()> { fs::create_dir_all(path) }
pub fn write(path: &Path, data:&[u8]) -> io::Result<()> { fs::write(path,data) }
pub fn write_str(path:&Path, data:&str) -> io::Result<()> { fs::write(path,data) }
pub fn write_bytes(path:&Path) -> io::Result<()> { fs::write(path,b"xyz\x00\xff") }
pub fn write_array(path:&Path) -> io::Result<()> { fs::write(path,&[0,255,3]) }
pub fn write_vec(path:&Path) -> io::Result<()> { fs::write(path,vec![1,255]) }
pub fn read(path:&Path) -> io::Result<Vec<u8>> { fs::read(path) }
pub fn rename(src:&Path,dst:&Path) -> io::Result<()> { fs::rename(src,dst) }
pub fn hard_link(src:&Path,dst:&Path) -> io::Result<()> { fs::hard_link(src,dst) }
pub fn canonicalize(path:&Path) -> io::Result<PathBuf> { path.canonicalize() }
pub fn read_link(path:&Path) -> io::Result<PathBuf> { fs::read_link(path) }
pub fn is_symlink(path:&Path)->bool { path.symlink_metadata().unwrap().file_type().is_symlink() }
pub fn is_file(path:&Path)->bool { fs::metadata(path).unwrap().file_type().is_file() }
pub fn same(p:&Path,q:&Path)->bool {p==q}
pub fn different(p:&Path,q:&Path)->bool {p!=q}
pub fn remove_dir_all(path:&Path)->io::Result<()> {fs::remove_dir_all(path)}
pub fn copy(src:&Path,dst:&Path) -> io::Result<u64> { fs::copy(src,dst) }
`;
const mutationRunner=`
import {Path} from "@rc2ts/path-values";
import {create_dir_all,write,write_str,write_array,write_vec,write_bytes,read,rename,hard_link,canonicalize,read_link,is_symlink,is_file,same,different,remove_dir_all} from "./lib";
const top=Path.new("sample"),sub=top.join("nested/s"),file=sub.join("data"),next=sub.join("moved");
console.log(create_dir_all(sub).ok,create_dir_all(sub).ok,write_str(file,"🦀").ok);
let data=read(file);
if(data.ok)console.log(data.value.join(","));
console.log(rename(file,next).ok,is_file(next),is_symlink(next));
const link=hard_link(next,file);
if(link.ok)console.log("linked",is_file(file));
else console.log("denied",link.error.raw_os_error());
const writable=link.ok?file:next;
console.log(write(writable,[1,2]).ok,write_array(writable).ok,write_vec(writable).ok,write_bytes(writable).ok);
let raw=read(next);
if(raw.ok)console.log(raw.value.join(","));
import {copy} from "./lib";
const copied=copy(writable,sub.join("copied"));
if(copied.ok)console.log(copied.value);
const loc=canonicalize(sub);
if(loc.ok)console.log(loc.value.ends_with("sample/nested/s"));
console.log(read_link(next).ok,same(sub,Path.new("sample//nested/./s/")),different(file,next));
console.log(remove_dir_all(writable).ok,is_file(writable),remove_dir_all(top).ok,remove_dir_all(top).ok);
`;
test("generated Unix filesystem operations are synchronous and preserve byte counts in both backends",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-io-mutations-"));
  try{
    // Android may disallow hard links even within the app's own tmpdir.
    // Compare the actual operation and error number with the host syscall.
    let hardLink="linked true";
    writeFileSync(join(dir,"source"),"data");
    try{linkSync(join(dir,"source"),join(dir,"target"));}
    catch(e){
      const errno=Math.abs((e as NodeJS.ErrnoException).errno!);
      expect([1,13]).toContain(errno);
      hardLink="denied "+errno;
    }
    for(const arch of ["arm64","x64"]){
      const {idx,out,file,target,ts}=fixture(dir,mutations,arch);
      expect(ts).toContain("fs.write(path, [0, 255, 3])");
      expect(ts).toContain("fs.remove_dir_all(path)");
      await Bun.write(target,ts);
      await idx.writePaths(new Map([[file,ts]]));
      const config=join(out,"tsconfig.json"),entry=join(out,"src/main.ts");
      await Bun.write(entry,mutationRunner);
      const audit=auditProbe(dir,target,config);
      expect(audit.causes,audit.log).toBe(0);
      const {probe,causes,log}=buildProbe(dir,entry,config);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,entry],[probe]]){
        const run=Bun.spawnSync(cmd,{cwd:out});
        expect(run.exitCode,cmd[0]+"\n"+run.stdout.toString()+run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe(
          "true true true\n240,159,166,128\ntrue true false\n"+hardLink+"\ntrue true true true\n"+
          "120,121,122,0,255\n5n\ntrue\nfalse true true\nfalse true true false\n");
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);
