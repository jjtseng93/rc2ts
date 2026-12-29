import {test,expect} from "bun:test";
import {mkdtempSync,rmSync,copyFileSync,mkdirSync,readFileSync,symlinkSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {translateFile,translateTree} from "../src/main";
import {translate} from "../src/translate";
import {compileRust} from "../src/rustc";
import {packageLibrary} from "../src/package-library";
import {fileSimilarity} from "../src/similarity-review";
import {buildProbe} from "./native-audit";

const root=join(import.meta.dir,".."),entrypoint=join(root,"rustc.ts");
const clang=Bun.which("clang")??Bun.which("clang-19");
const book=join(import.meta.dir,"fixtures/minigrep");
const original=(name:string)=>readFileSync(join(book,"src",name+".rs"),"utf8");
const read=(file:string)=>readFileSync(file,"utf8");

function run(dir:string,cmd:string[],args:string[],ignore?:string,stdin?:string):[number,string,string]{
  const env={...process.env};
  if(ignore===undefined)delete env.IGNORE_CASE;
  else env.IGNORE_CASE=ignore;
  const p=Bun.spawnSync([...cmd,...args],{cwd:dir,env,stdin:stdin===undefined?"ignore":Buffer.from(stdin),timeout:10_000});
  return [p.exitCode,p.stdout.toString(),p.stderr.toString()];
}

function command(dir:string,cmd:string[]){
  const p=Bun.spawnSync(cmd,{cwd:dir,stdin:"ignore",timeout:120_000});
  expect(p.exitCode,cmd.join(" ")+"\n"+p.stderr.toString()).toBe(0);
  return p.stdout.toString();
}
function compilerProducts(dir:string,bundle:string){
  const main=join(book,"src/main.rs"),library=join(book,"src/lib.rs");
  const native=join(dir,process.platform==="win32"?"rustc.exe":"rustc");
  command(dir,[process.execPath,entrypoint,"--build-aot"]);
  const programs:string[][]=[];
  for(const mode of ["jit","aot"]){
    const cmd=mode==="jit"?[process.execPath,entrypoint]:[native];
    command(dir,[...cmd,main,"--emit=ts,mir,llvm-ir,dep-info","--out-dir",mode]);
    const file=join(dir,mode,"main");
    expect(read(file+".ts")).toBe(read(bundle));
    expect(read(file+".d")).toContain(join(book,"Cargo.toml").replaceAll(" ","\\ "));
    expect(read(file+".d")).toContain(library.replaceAll(" ","\\ "));
    programs.push([process.execPath,file+".ts"]);
    if(clang){
      command(dir,[clang,mode==="jit"?"-O0":"-O3","-Wno-override-module",file+".ll","-lm","-o",file]);
      programs.push([file]);
    }
  }
  for(const ext of ["ts","ll","mir"])
    expect(read(join(dir,"jit/main."+ext))).toBe(read(join(dir,"aot/main."+ext)));
  const ir=join(dir,"jit/main.ll");
  const assembler=Bun.which("llvm-as-19")??Bun.which("llvm-as");
  const opt=Bun.which("opt-19")??Bun.which("opt");
  if(assembler)command(dir,[assembler,ir,"-o","main.bc"]);
  if(opt)command(dir,[opt,"-passes=verify","-disable-output",ir]);
  const {probe,causes,log}=buildProbe(join(dir,"jit"),"tests/file-library-aot.ts");
  expect(causes,log).toBe(0);
  expect(command(dir,[probe,main,"minigrep="+library])).toBe(read(ir));
  return programs;
}

test("unmodified Rust Book files run as a package, standalone TS and through the LLVM compiler",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-search-"));
  try{
    const bundle=join(dir,"app.ts"),tree=join(dir,"out");
    await translateFile(join(book,"src/main.rs"),bundle);
    const {written,errors}=await translateTree(book,tree);
    expect(errors).toEqual([]);
    expect(written).toBe(2);
    const main=join(tree,"src/main.ts"),lib=join(tree,"src/lib.ts");
    expect(read(main)).toContain('import { search, search_case_insensitive } from "./lib"');
    expect(read(main)).toContain("Config.build(args).unwrap_or_else(");
    expect(read(lib)).toContain("function search_case_insensitive(");
    expect(read(lib)).toContain("function case_sensitive()");
    expect(read(bundle)).toContain("Bun.file(");
    expect(read(bundle)).not.toContain("import {");
    for(const [path,source] of [[main,original("main")],[lib,original("lib")],[bundle,original("lib")+original("main")]]){
      expect(fileSimilarity(path,source,read(path)).rawScore,path).toBeGreaterThanOrEqual(.60);
    }
    // These execute the original two #[test] functions only in the library.
    expect(run(dir,[process.execPath,lib],[])).toEqual([0,"",""]);
    for(const file of [lib,main,bundle]){
      const {probe,causes,log}=buildProbe(dir,file,null);
      expect(causes,log).toBe(0);
      if(file===lib)expect(run(dir,[probe],[])).toEqual([0,"",""]);
    }
    const data="中文 檔案👩🏽‍💻.txt",bad="broken",long="x".repeat(65535)+"🦀";
    await Bun.write(join(dir,data),"\uFEFFRust\r\nU+0000\0Rust\n\n"+long+"\r\n中文 Rust👩🏽‍💻\nTrust me.\r");
    await Bun.write(join(dir,bad),new Uint8Array([65,10,0xf0,0x80,0x80,0x80]));
    await Bun.write(join(dir,"empty"),"");
    const multi="Rust and 🦀\n".repeat(1025);
    await Bun.write(join(dir,"multiple"),multi);
    await Bun.write(join(dir,"scripts"),"ΟΣ\nΟΣΑ\nİstanbul\nAΣ\u0301\nİ\n");
    const rust="\uFEFFRust\nU+0000\0Rust\n中文 Rust👩🏽‍💻\n";
    const sample=read(join(book,"poem.txt")).split("\n").slice(0,2).join("\n")+"\n";
    type Case=[string[],string|undefined,number,string,string];
    const cases:Case[]=[
      [["nobody",join(book,"poem.txt")],undefined,0,sample,""],
      [["Rust",data],undefined,0,rust,""],
      [["rust",data],undefined,0,"Trust me.\r\n",""],
      [["rUsT",data],"",0,rust+"Trust me.\r\n",""],
      [["RUST",data],"0",0,rust+"Trust me.\r\n",""],
      [["👩🏽‍💻",data],undefined,0,"中文 Rust👩🏽‍💻\n",""],
      [["🦀",data],undefined,0,long+"\n",""],
      [["",data],undefined,0,"\uFEFFRust\nU+0000\0Rust\n\n"+long+"\n中文 Rust👩🏽‍💻\nTrust me.\r\n",""],
      [["","empty"],undefined,0,"",""],
      [["Rust","multiple"],undefined,0,multi,""],
      [["ος","scripts"],"1",0,"ΟΣ\n",""],
      [["i\u0307","scripts"],"1",0,"İstanbul\nİ\n",""],
      [["aς","scripts"],"1",0,"AΣ\u0301\n",""],
      [[],undefined,1,"","Problem parsing arguments: not enough arguments\n"],
      [["x"],undefined,1,"","Problem parsing arguments: not enough arguments\n"],
      [["x","missing"],undefined,1,"","Application error: No such file or directory (os error 2)\n"],
      [["x","."],undefined,1,"","Application error: Is a directory (os error 21)\n"],
      [["A",bad],undefined,1,"","Application error: stream did not contain valid UTF-8\n"],
    ];
    const probe=join(dir,process.platform==="win32"?"probe.exe":"probe");
    for(const cmd of [[process.execPath,main],[probe],...compilerProducts(dir,bundle)]){
      for(const [args,env,status,out,err] of cases)
        expect(run(dir,cmd,args,env),cmd.at(-1)+" "+JSON.stringify(args)).toEqual([status,out,err]);
    }
    expect(run(dir,[process.execPath,"-"],["Rust",data],undefined,read(bundle))).toEqual([0,rust,""]);
  }finally{rmSync(dir,{recursive:true,force:true});}
},300_000);

test("resolve the package library and its public functions by name, without running a build script",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-peer-"));
  try{
    const src=join(dir,"src"),entry=join(src,"main.rs"),dest=join(dir,"program.ts");
    mkdirSync(src);
    await Bun.write(join(dir,"Cargo.toml"),'[package]\nname="other-name"\nversion="1.0.0"\n[lib]\npath="src/filter.rs"\n');
    copyFileSync(join(book,"src/lib.rs"),join(src,"filter.rs"));
    const source=original("main").replace("minigrep::{search,","other_name::{search as find,").replace("search(&","find(&");
    await Bun.write(entry,source);
    await translateFile(entry,dest);
    expect(read(dest)).toContain("search: find");
    expect(run(dir,[process.execPath,dest],["line","src/filter.rs"])[0]).toBe(0);
    const ir=await compileRust(entry,packageLibrary);
    expect(ir).toContain("_search_case_insensitive");
    expect(ir).not.toContain("minigrep");
    if(clang){
      await Bun.write(join(dir,"app.ll"),ir);
      command(dir,[clang,"-Wno-override-module","app.ll","-o","app"]);
      expect(run(dir,[join(dir,"app")],["line","src/filter.rs"]))
        .toEqual(run(dir,[process.execPath,dest],["line","src/filter.rs"]));
    }
    const denied=run(dir,[process.execPath,entrypoint],[entry,"--emit=llvm-ir","-o",join(src,"filter.rs")]);
    expect(denied[0]).toBe(1);
    expect(denied[2]).toContain("overwrite dependency");
    expect(read(join(src,"filter.rs"))).toBe(original("lib"));
    await Bun.write(join(src,"filter.rs"),original("lib").replace("pub fn search","fn search"));
    await expect(translateFile(entry,dest)).rejects.toThrow("unresolved");
    await expect(compileRust(entry,packageLibrary)).rejects.toThrow("unresolved");
    await Bun.write(entry,original("main"));
    await expect(translateFile(entry,dest)).rejects.toThrow("unresolved");
    await expect(compileRust(entry,packageLibrary)).rejects.toThrow("unresolved");
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

test("a sibling library cannot escape the package through a link",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-peer-link-"));
  try{
    const root=join(dir,"copy"),entry=join(root,"src/main.rs");
    mkdirSync(join(root,"src"),{recursive:true});
    copyFileSync(join(book,"Cargo.toml"),join(root,"Cargo.toml"));
    copyFileSync(join(book,"src/main.rs"),entry);
    copyFileSync(join(book,"src/lib.rs"),join(dir,"outside.rs"));
    symlinkSync(join(dir,"outside.rs"),join(root,"src/lib.rs"));
    expect(packageLibrary(entry,"minigrep")).toBeUndefined();
    await expect(translateFile(entry,join(dir,"out.ts"))).rejects.toThrow("unresolved");
    await expect(compileRust(entry,packageLibrary)).rejects.toThrow("unresolved");
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test("reject non-standard file bindings, unresolved methods and mismatched argument types",()=>{
  const source='use std::fs; fn main(){let text=fs::read_to_string("data").unwrap();println!("{text}");}';
  expect(()=>translate(source.replace("std::fs","remote::fs"))).toThrow("unresolved");
  expect(()=>translate(source.replace("use std::fs;",""))).toThrow("unresolved");
  expect(()=>translate(source.replace("use std::fs;","use std::fs;use std::env as fs;"))).toThrow("conflicting");
  expect(()=>translate(source.replace('"data"',"42"))).toThrow("E0308");
  expect(()=>translate(source.replace(".unwrap()",".unknown()"))).toThrow("unsupported text method");
});
