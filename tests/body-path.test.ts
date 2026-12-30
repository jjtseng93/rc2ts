import {expect,test} from "bun:test";
import {mkdtempSync,mkdirSync,writeFileSync,symlinkSync,unlinkSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {bodyModule} from "../src/body-emitter";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {Path,PathBuf,OsStr,OsString} from "../src/std-path-values";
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

test("Unix paths preserve lexical parent and extension boundaries",()=>{
  for(const [s,p,n,stem,ext] of [
    ["",null,null,null,null],["////",null,null,null,null],[".","",null,null,null],["..","",null,null,null],
    ["./file",".","file","file",null],["a///b///./","a","b","b",null],["a/..","a",null,null,null],
    ["a/./b/../name.","a/./b/..","name.","name",""],["//🦀/界.txt","//🦀","界.txt","界","txt"],
    ["/.cfg","/",".cfg",".cfg",null],[".a.b","",".a.b",".a","b"],["a\\b","","a\\b","a\\b",null],
  ] as const){
    const path=Path.new(s);
    expect(path.parent()?.text??null).toBe(p);
    expect(path.file_name()?.text??null).toBe(n);
    expect(path.file_stem()?.text??null).toBe(stem);
    expect(path.extension()?.text??null).toBe(ext);
  }
  const path=PathBuf.from("a//./b");
  expect(path.eq(Path.new("a/b/."))).toBe(true);
  expect(path.eq(Path.new("./a/b"))).toBe(false);
  expect(path.eq(Path.new("a/../a/b"))).toBe(false);
  expect(OsStr.new("a//./b").eq(OsStr.new("a/b"))).toBe(false);
  expect(OsString.from("界").eq(OsStr.new("界"))).toBe(true);
  expect(path.starts_with("a/b")).toBe(true);
  expect(path.ends_with("a/b")).toBe(true);
  expect(path.ends_with("/b")).toBe(false);
  expect(path.starts_with("./a")).toBe(false);
  expect(path.join("").text).toBe("a//./b/");
  expect(path.join("/root").text).toBe("/root");
  expect(path.join("..").text).toBe("a//./b/..");
  expect(path.with_extension("rs").text).toBe("a//./b.rs");
  expect(path.with_file_name("d").text).toBe("a/d");
  const clone=path.clone();
  clone.push("e");
  expect(path.text).toBe("a//./b");
  expect(clone.pop()).toBe(true);
  expect(clone.text).toBe("a//./b");
  path.set_file_name("..");
  expect(path.set_extension("rs")).toBe(false);
  expect(()=>path.set_extension("a/b")).toThrow();
  expect(path.text).toBe("a/..");
  path.set_file_name(".dot");
  expect(path.text).toBe("a/../.dot");
  expect(path.set_extension("rs")).toBe(true);
  expect(path.text).toBe("a/../.dot.rs");
  path.clear();
  expect(path.pop()).toBe(false);
  const s=OsString.from("界");
  s.push(OsStr.new("🦀"));
  expect(s.len()).toBe(7);
  expect(s.to_str()).toBe("界🦀");
  expect(()=>s.push("\ud800")).toThrow(TypeError);
  expect(()=>Path.new("\udc00")).toThrow(TypeError);
  expect(s.text).toBe("界🦀");
});

test("metadata follows symlinks and observes removal and replacement",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-path-metadata-"));
  try{
    const file=join(dir,"child"),link=join(dir,"link"),p=Path.new(link);
    symlinkSync(file,link);
    expect(p.exists()).toBe(false);
    writeFileSync(file,"");
    expect(p.is_file()).toBe(true);
    expect(p.is_dir()).toBe(false);
    unlinkSync(file);
    mkdirSync(file);
    expect(p.is_dir()).toBe(true);
    expect(p.is_file()).toBe(false);
    expect(p.exists()).toBe(true);
    expect(Path.new("").exists()).toBe(false);
    expect(Path.new(dir+"\0").exists()).toBe(false);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test("path methods require standard bindings, Unix targets and valid receiver access",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-path-invalid-"));
  try{
    const imports="use std::path::{Path,PathBuf}; use std::ffi::{OsStr,OsString};";
    for(const code of [
      "fn bad(path:&PathBuf){path.push(\"a\");}",
      "fn bad(path:&PathBuf)->OsString{path.into_os_string()}",
      "fn bad(path:&mut Path){path.push(\"a\");}",
      "fn bad(path:&mut PathBuf){path.push(2);}",
      "fn bad(path:&mut PathBuf){path.pop(4);}",
      "fn bad(path:&Path)->String{path.display()}",
      "fn bad(path:&Path)->&str{path.to_string_lossy()}",
      "fn bad(path:&Path)->bool{path.exists::<bool>()}",
      "fn bad(path:&Path)->bool{path.is_empty()}",
      "fn bad(path:&OsStr)->&Path{path}",
      "fn bad(path:&OsStr)->PathBuf{path.join(\"x\")}",
      "fn bad(os:&OsString)->&OsStr{os.as_path()}",
      "fn bad()->PathBuf{PathBuf::new(3)}",
      "fn bad()->PathBuf{PathBuf::<u8>::new()}",
      "fn bad()->PathBuf{PathBuf::from(true)}",
      "fn bad()->&Path{Path::new(String::new())}",
    ])expect(()=>fixture(dir,imports+code),code).toThrow(SyntaxError);
    const local="struct Path(u32); fn a(p:&Path)->bool{p.exists()}";
    expect(()=>fixture(dir,local)).toThrow(SyntaxError);
    const code=fixture(dir,"struct Path(u32); fn a(p:&Path)->u32{p.0}").ts;
    expect(code).not.toContain("@rc2ts/path-values");
    expect(()=>fixture(dir,imports+"fn a(p:&Path)->bool{p.exists()}","x64","windows")).toThrow();
  }finally{rmSync(dir,{recursive:true,force:true});}
});
const paths=`
use std::path::{Path, PathBuf as BufferPath};
use std::ffi::{OsStr, OsString};

pub fn output(path: &Path, suffix: &OsStr) -> BufferPath {
    let mut output = path.join("中").join("suffix");
    output.set_extension(suffix);
    output
}

pub fn flags(dir: &Path) -> Vec<OsString> {
    let mut arg = OsString::from("/LIBPATH:");
    arg.push(dir);
    vec![arg, dir.as_os_str().to_owned()]
}

pub fn up(dir: &Path) -> Option<&Path> { dir.parent() }
pub fn exists(path: &Path) -> bool { path.exists() }
pub fn ending(path: &Path) -> Option<&str> { path.extension().and_then(|v| v.to_str()) }
pub fn stem(path: &Path) -> Option<&OsStr> { path.file_stem() }
pub fn basename(path: &Path) -> Option<&OsStr> { path.file_name() }
pub fn lossless(path: &Path) -> String { path.to_string_lossy().into_owned() }
pub fn issue(path: &Path) -> String { format!("{}: error", path.display()) }
pub fn arg_bytes(arg: &OsStr) -> usize { arg.len() }
pub fn refpath(path: &BufferPath) -> &Path { path }
pub fn direct(path: &BufferPath) -> &Path { path.as_path() }
pub fn as_opt(path: &Option<BufferPath>) -> Option<&Path> { path.as_deref() }
pub fn text(path: &str) -> BufferPath { path.into() }
pub fn new_path(path: &str) -> &Path { Path::new(path) }
pub fn new_os(path: &str) -> &OsStr { OsStr::new(path) }
pub fn duplicate(x: &BufferPath) -> BufferPath { x.clone() }
pub fn other(path: &Path) -> BufferPath { path.with_file_name("new.name").with_extension("rs") }
pub fn matches(path: &Path) -> bool { path.is_absolute() && path.starts_with("/abc") && path.ends_with("file") }
pub fn convert(path: &Path) -> OsString { BufferPath::from(path).into_os_string() }
pub fn test_empty() -> bool {
    let mut os = OsString::new();
    os.push("🦀");
    os.clear();
    os.is_empty()
}
pub fn edit(path: &mut BufferPath) -> bool {
    path.push("foo");
    path.set_file_name("bar");
    path.pop()
}
pub fn make(head: &str, tail: &OsStr) -> BufferPath {
    let mut base = BufferPath::new();
    base.push(head);
    base.push(tail);
    base
}
pub fn is_file(path: &Path) -> bool { path.is_file() }
pub fn is_dir(path: &Path) -> bool { path.is_dir() }
`;
const runner=`
import {Path,PathBuf,OsString,OsStr} from "@rc2ts/path-values";
import {output,flags,up,exists,ending,stem,basename,lossless,issue,arg_bytes,refpath,direct,as_opt,text,new_path,new_os,duplicate,other,matches,convert,test_empty,edit,make} from "./lib";
const dir=Path.new("/abc//./file"),ext=OsStr.new("rs");
const a=output(dir,ext);
console.log(a.text,flags(dir)[0]?.text,up(a)?.text,exists(Path.new(".")),ending(a),stem(a)?.text,basename(a)?.text);
console.log(lossless(a),issue(a),arg_bytes(new_os("界🦀")),refpath(a).text,direct(a).text,as_opt(null),as_opt(a)?.text);
console.log(text("a").text,new_path("b").text,duplicate(a).text,other(a).text,matches(dir),convert(dir).text,test_empty(),edit(a),a.text,make("x",ext).text);
import {is_file,is_dir} from "./lib";
console.log(is_file(new_path("tsconfig.json")),is_dir(new_path("src")),is_file(new_path("src")),is_dir(new_path("missing")));
`;
test("path aliases and OS strings retain their methods in mixed native calls",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-body-path-"));
  try{
    for(const arch of ["arm64","x64"]){
      const {idx,out,file,target,ts}=fixture(dir,paths,arch);
      expect(ts).toContain('PathBuf as BufferPath');
      expect(ts).toContain('path.join("中").join("suffix")');
      expect(similarity(paths,ts)).toBeGreaterThanOrEqual(.6);
      await Bun.write(target,ts);
      await idx.writePaths(new Map([[file,ts]]));
      const config=join(out,"tsconfig.json"),entry=join(out,"src/main.ts");
      await Bun.write(entry,runner);
      const audit=auditProbe(dir,target,config);
      expect(audit.causes,audit.log).toBe(0);
      const {probe,causes,log}=buildProbe(dir,entry,config);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,entry],[probe]]){
        const run=Bun.spawnSync(cmd,{cwd:out});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe(
          "/abc//./file/中/suffix.rs /LIBPATH:/abc//./file /abc//./file/中 true rs suffix suffix.rs\n"+
          "/abc//./file/中/suffix.rs /abc//./file/中/suffix.rs: error 7 /abc//./file/中/suffix.rs /abc//./file/中/suffix.rs null /abc//./file/中/suffix.rs\n"+
          "a b /abc//./file/中/suffix.rs /abc//./file/中/new.rs true /abc//./file true true /abc//./file/中/suffix.rs x/rs\n"+
          "true true false false\n");
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);

test("cross-module projections retain path field identities and generic arguments",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-cross-path-"));
  try{
    const base=join(dir,"sample"),out=join(dir,"out","arm64");
    const consumer=`
use crate::model::{Config,Slot};
use std::path::PathBuf as Buf;
pub fn output(c: &Config) -> Buf { c.root.join(&c.name).with_extension("out") }
pub fn append(c: &mut Config, key: &str) { c.root.push(key); }
pub fn copy(slot: &Slot<Buf>) -> Buf { slot.value.clone() }
`;
    const model=`
use std::path::PathBuf;
use std::ffi::OsString;
pub struct Config { pub root: PathBuf, pub name: OsString }
pub struct Slot<T> { pub value:T }
pub fn config(root:&str,name:&str)->Config { Config{root:PathBuf::from(root),name:OsString::from(name)} }
pub fn slot(c:&Config)->Slot<PathBuf> {Slot{value:c.root.clone()}}
`;
    await Bun.write(join(base,"Cargo.toml"),'[package]\nname="sample"\nedition="2024"\n');
    const rs=(name:string)=>join(base,"src",name+".rs");
    await Bun.write(rs("lib"),"pub mod model;pub mod consumer;");
    await Bun.write(rs("consumer"),consumer);
    await Bun.write(rs("model"),model);
    const idx=moduleIndex(base,out,hostCfg("arm64","linux")),targets=new Map<string,string>();
    for(const [name,src] of [["model",model],["consumer",consumer]]){
      const file=rs(name),target=idx.target(file);
      const resolver=idx.resolver(file,target,dep=>targets.get(dep),true);
      const ts=bodyModule(rustTokens(src,true),resolver.recordIndex!(),resolver);
      targets.set(file,ts);
      await Bun.write(target,ts);
    }
    await idx.writePaths(targets);
    const input=await Bun.file(join(out,"src/@consumer.d.ts")).text();
    expect(input).toContain('root: import("@rc2ts/path-values").PathBuf;');
    expect(input).toContain('name: import("@rc2ts/path-values").OsString;');
    const main=join(out,"main.ts"),config=join(out,"tsconfig.json");
    await Bun.write(main,`
import {config,slot} from "./src/model";
import {copy,output,append} from "./src/consumer";
const v=config("/abc", "name.rs"),s=slot(v);
append(v,"dir");
console.log(output(v).text,copy(s).text);
`);
    for(const f of targets.keys()){
      const result=auditProbe(dir,idx.target(f),config);
      expect(result.causes,result.log).toBe(0);
    }
    const {causes,log,probe}=buildProbe(dir,main,config);
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,main],[probe]]){
      const run=Bun.spawnSync(cmd,{cwd:out});
      expect(run.exitCode,run.stderr.toString()).toBe(0);
      expect(run.stdout.toString()).toBe("/abc/dir/name.out /abc\n");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);

test("AsRef uses a standard definition, a supported target and a sized object source",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-asref-types-"));
  try{
    const imports="use std::path::{Path,PathBuf};use std::ffi::OsStr;use std::process::Command;";
    const call="fn accept(x:&dyn AsRef<OsStr>){}";
    for(const code of [
      call+'fn bad(){accept("unsized");}',
      call+'fn bad(){accept(&1);}',
      call+'fn bad(p:&Path){accept(p);}',
      call+'fn bad(p:&dyn AsRef<Path>){accept(p);}',
      'fn bad(s:&str){let p = s as &dyn AsRef<OsStr>;}',
      'fn bad(p:impl AsRef<Path>){Command::new(p);}',
      'fn bad(p:impl AsRef<OsStr>){std::fs::read(p);}',
      'fn bad(p:impl AsRef<Path>){p.join("x");}',
      'fn bad(p:&dyn AsRef<OsStr>)->&Path{p.as_ref()}',
      'fn bad(p:impl AsRef<Path>)->PathBuf{PathBuf::from(p)}',
      'fn bad(p:&mut dyn AsRef<OsStr>){}',
      'fn bad(p:&dyn AsRef<u8>){}',
      'fn bad(p:&dyn AsRef<Path>+Send){}',
      'fn bad()->impl AsRef<Path>{"x"}',
      'trait AsRef<T>{fn as_ref(&self)->&T;}fn bad(p:impl AsRef<Path>){}',
    ])expect(()=>fixture(dir,imports+code),code).toThrow();
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test("mixed command arguments preserve AsRef targets across executable module boundaries",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-asref-"));
  try{
    const base=join(dir,"sample");
    const model=`
use std::path::{Path,PathBuf};
use std::ffi::{OsStr,OsString};
use std::process::Command;
use std::convert::AsRef as View;
pub fn make(input: &[&dyn AsRef<OsStr>]) -> Command {
    let mut cmd = Command::new("example");
    cmd.args(input);
    cmd
}
pub fn extension(src: impl AsRef<Path>) -> PathBuf {
    let path = src.as_ref();
    path.with_extension("toml")
}
pub fn basename(src: &dyn View<Path>) -> OsString {
    src.as_ref().file_name().unwrap().to_os_string()
}
pub fn built(input: &[&dyn AsRef<OsStr>]) -> String {
    input.iter().map(|s| s.as_ref().to_str().unwrap()).collect::<Vec<_>>().join(" ")
}
`;
    const consumer=`
use std::path::Path;
use std::ffi::OsStr;
use crate::model::{make,extension,basename,built};
pub fn mixed(path:&Path, name:&String) -> String {
    let args: &[&dyn AsRef<OsStr>] = &[&"tool", name, &path];
    built(args)
}
pub fn cast(v:&&str) -> String {
    built(&[v as &dyn AsRef<OsStr>])
}
pub fn test_refs(p:&str) -> String {
    let file = extension(p);
    let name = basename(&file);
    let cmd = make(&[&"flag", &file, &name]);
    built(&[&cmd.get_program(), &name])
}
`;
    await Bun.write(join(base,"Cargo.toml"),'[package]\nname="sample"\nedition="2024"\n');
    const rs=(name:string)=>join(base,"src",name+".rs");
    await Bun.write(rs("lib"),"pub mod model;pub mod consumer;");
    await Bun.write(rs("model"),model);
    await Bun.write(rs("consumer"),consumer);
    for(const arch of ["arm64","x64"]){
      const out=join(dir,"out",arch);
      const idx=moduleIndex(base,out,hostCfg(arch,"linux")),targets=new Map<string,string>();
      for(const [name,src] of [["model",model],["consumer",consumer]]){
        const file=rs(name),target=idx.target(file);
        const resolver=idx.resolver(file,target,dep=>targets.get(dep),true);
        const ts=bodyModule(rustTokens(src,true),resolver.recordIndex!(),resolver);
        targets.set(file,ts);
        await Bun.write(target,ts);
      }
      expect(targets.get(rs("model"))).toContain("type AsRef as View");
      expect(targets.get(rs("consumer"))).toContain('["tool", name, path]');
      await idx.writePaths(targets);
      const main=join(out,"main.ts"),config=join(out,"tsconfig.json");
      await Bun.write(main,`
import {Path} from "@rc2ts/path-values";
import {mixed,cast,test_refs} from "./src/consumer";
console.log(mixed(Path.new("dir/界.txt"),"flag"));
console.log(cast("ok"));
console.log(test_refs("test/資料.txt"));
`);
      for(const f of targets.keys()){
        const result=auditProbe(dir,idx.target(f),config);
        expect(result.causes,result.log).toBe(0);
      }
      const {causes,log,probe}=buildProbe(dir,main,config);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,main],[probe]]){
        const run=Bun.spawnSync(cmd,{cwd:out});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe("tool flag dir/界.txt\nok\nexample 資料.toml\n");
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);
