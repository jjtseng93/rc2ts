import {expect,test} from "bun:test";
import {fstatSync,mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {bodyModule} from "../src/body-emitter";
import {hostCfg,rustTokens} from "../src/rust";
import {IoKind} from "../src/std-io-values";
import {File,BufReader} from "../src/std-reader-values";
import {collectionLibrary} from "./hash-package";
import {auditProbe,buildProbe} from "./native-audit";

async function fixture(dir:string,arch:string,code:string){
  const library=await collectionLibrary(dir,`
pub mod fs { pub struct File; }
pub mod io { pub trait BufRead {} pub struct BufReader<R> {} pub struct Error;
    pub type Result<T> = core::result::Result<T,Error>; }
pub mod path { pub struct Path; }
`);
  const base=join(dir,"sample"),out=join(dir,"out",arch),file=join(base,"src/lib.rs");
  await Bun.write(join(base,"Cargo.toml"),'[package]\nname="sample"\nedition="2024"\n');
  await Bun.write(file,code);
  const idx=moduleIndex(base,out,hostCfg(arch,"linux"),new Map(),library);
  const target=idx.target(file);
  function emit(){
    const r=idx.resolver(file,target,()=>undefined,true);
    return bodyModule(rustTokens(code,true),r.recordIndex!(),r);
  }
  return {idx,target,file,out,emit};
}
const direct=`use std::fs::File as Input;
use std::io::{self, BufRead as _, BufReader as Buffered};
use std::path::Path;
pub fn first(path:&Path) -> io::Result<String>{
    let handle=Input::open(path)?;
    let reader=Buffered::new(handle);
    for line in reader.lines(){
        return line;
    }
    Ok(String::new())
}
pub fn count(path:&Path)->io::Result<usize>{
    let handle=Input::open(path)?;
    let reader=Buffered::new(handle);
    let mut total=0usize;
    for line in reader.lines(){
        let value=line?;
        total+=value.len();
    }
    Ok(total)
}
pub fn strict(path:&Path)->String{
    let handle=Input::open(path).unwrap();
    let reader=Buffered::new(handle);
    for line in reader.lines(){
        return line.expect("UTF-8");
    }
    String::new()
}
`;
const mapped=`use std::fs::File;
use std::io::{BufRead, BufReader};
use std::path::Path;
pub fn scan(file:&Path) -> Result<Vec<String>,String>{
    let handle=File::open(file).map_err(|e|format!("Failed to open {}: {e}",file.display()))?;
    let reader=BufReader::new(handle);
    let mut text=Vec::new();
    for (i,line) in reader.lines().enumerate(){
        let line=line.map_err(|e|format!("Failed to read {}: {e}",file.display()))?;
        if line.is_empty(){continue;}
        text.push(format!("{}:{}",i+1,line));
    }
    Ok(text)
}
`;

test("File and BufReader owners close on drop, break, failure and EOF",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-reader-drop-"));
  try{
    const name=join(dir,"input");
    const head="\ufeff"+"a".repeat(8188)+"🦀";
    await Bun.write(name,Buffer.concat([Buffer.from(head+"\r\n"),Buffer.from([255,10]),Buffer.from("ok\r")]));
    const raw=File.open(name).unwrap();
    const fd=raw.fd;
    using file=new File(raw);
    using reader=BufReader.new(file);
    expect(()=>BufReader.new(file)).toThrow("moved file");
    const stream=reader.lines();
    expect(()=>reader.lines()).toThrow("moved reader");
    const values=Array.from(stream,line=>line.ok?line.value:line.error.kind());
    expect(values).toEqual([head,IoKind.InvalidData,"ok\r"]);
    expect(()=>fstatSync(fd)).toThrow();
    for(const mode of ["unused","break","error"]){
      const raw=File.open(name).unwrap(),fd=raw.fd;
      function read(){
        using f=new File(raw);
        if(mode==="unused")return;
        using r=BufReader.new(f);
        for(const line of r.lines()){
          if(mode==="error")throw Error("stop");
          expect(line.ok).toBeTrue();
          break;
        }
        expect(()=>fstatSync(fd)).toThrow();
      }
      if(mode==="error")expect(read).toThrow("stop");
      else read();
      expect(()=>fstatSync(fd)).toThrow();
    }
    expect(File.open(name+"\0").error.kind()).toBe(IoKind.InvalidInput);
    expect(File.open(name+".missing").error.kind()).toBe(IoKind.NotFound);
    using folder=new File(File.open(dir).unwrap());
    using r=BufReader.new(folder);
    const result=r.lines()[Symbol.iterator]().next();
    expect(!result.done&&!result.value.ok&&result.value.error.kind()).toBe(IoKind.IsADirectory);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test("the translator requires BufRead and checked, single-owner transfers",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-reader-invalid-"));
  const input=direct.slice(0,direct.indexOf("pub fn count"));
  try{
    expect((await fixture(dir,"arm64",input)).emit()).toContain("using reader = Buffered.new(handle)");
    for(const bad of [
      input.replace("BufRead as _, ",""),
      input.replace("Input::open(path)?","Input::open(path)"),
      input.replace("Input::open(path)?","Input::open(path).is_ok()"),
      input.replace("let handle","let mut handle"),
      input.replace("let reader","let extra=handle; let reader"),
      input.replace("for line","let again=Buffered::new(handle); for line"),
      input.replace("for line","for a in reader.lines(){} for line"),
      input.replace("for line","let f=||{for x in reader.lines(){} }; f(); for line"),
      input.replace("for line","loop{for x in reader.lines(){} break;} for line"),
      input.replace("for line","let iter=reader.lines(); for line"),
      input.replace("pub fn first","struct Input; pub fn first"),
    ])expect((await fixture(dir,"arm64",bad)).emit,bad).toThrow();
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test("native line loops preserve errors, UTF-8 byte lengths and indices across continue",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-reader-loop-"));
  try{
    for(const arch of ["arm64","x64"]){
      const code=direct+mapped.slice(mapped.indexOf("pub fn scan")).replace("File::open","Input::open").replace("BufReader::new","Buffered::new");
      const {idx,target,file,out,emit}=await fixture(dir,arch,code);
      const ts=emit();
      expect(ts).toContain("type BufRead as _");
      expect(ts).toContain("(reader satisfies _).lines().enumerate()");
      expect(ts).toContain("for (let { index: i, line } of ");
      await Bun.write(target,ts);
      await idx.writePaths(new Map([[file,ts]]));
      const config=join(out,"tsconfig.json"),entry=join(out,"main.ts");
      await Bun.write(join(out,"lines.txt"),"a\r\n\n🦀é\r");
      await Bun.write(join(out,"bad.txt"),new Uint8Array([97,10,255]));
      await Bun.write(entry,`import {first,count,strict} from "./src/lib";
import {Path} from "@rc2ts/path-values";
for(const name of ["lines.txt","bad.txt","missing.txt"]){
 const p=Path.new(name),raw=first(p),size=count(p);
 if(raw.ok)console.log(raw.value);else console.log(raw.error.to_string());
 if(size.ok)console.log(size.value);else console.log(size.error.to_string());
}
console.log(strict(Path.new("lines.txt")));
import {scan} from "./src/lib";

for(const name of ["lines.txt","bad.txt","missing.txt"]){
 const data=scan(Path.new(name));
 if(data.ok)console.log(data.value.join("|"));
 else console.log(data.error);
}
`);
      const audit=auditProbe(dir,target,config);
      expect(audit.causes,audit.log).toBe(0);
      const build=buildProbe(dir,entry,config);
      expect(build.causes,build.log).toBe(0);
      for(const args of [[process.execPath,entry],[build.probe]]){
        const result=Bun.spawnSync(args,{cwd:out});
        const stdout=result.stdout.toString();
        expect(result.exitCode,result.stderr.toString()).toBe(0);
        expect(stdout).toStartWith("a\n8\na\nstream did not contain valid UTF-8\n");
        expect(stdout).toContain(" (os error 2)\n");
        expect(stdout).toContain("a\n1:a|3:🦀é\r\nFailed to read bad.txt: stream did not contain valid UTF-8\n");
        expect(stdout).toContain("Failed to open missing.txt:");
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},30000);
