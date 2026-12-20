import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {moduleIndex} from "../src/modules";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {cast} from "../src/std-c";
import {buildProbe} from "./native-audit";

const root=resolve(import.meta.dir,"..");
function run(cmd:string[],args:string[],out:string,status=0){
  const p=Bun.spawnSync([...cmd,...args],{cwd:root});
  expect(p.exitCode,p.stderr.toString()).toBe(status);
  expect(p.stderr.toString()).toBe("");
  expect(p.stdout.toString()).toBe(out);
}

test("C entry points match the upstream stdout and preserve the argument count in Native AOT",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-entry-"));
  try{
    for(const name of ["operations","structs","return-tuple"]){
      const path="rustc_codegen_gcc/tests/run/"+name;
      const rs=readFileSync(join(root,"compiler",path+".rs"),"utf8");
      const entry="output/"+path+".ts";
      const ts=readFileSync(join(root,entry),"utf8");
      expect(similarity(rs,ts)).toBeGreaterThanOrEqual(.6);
      expect(ts).toContain("libc.printf(");
      expect(ts).toContain("as $const<u8> as $const<i8>");
      const output=rs.match(/\/\/   stdout: (.*(?:\n\/\/     .*)*)/)![1].replaceAll("\n//     ","\n")+"\n";
      const {probe,causes,log}=buildProbe(dir,entry);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,entry],[probe]]){
        run(cmd,[],output);
        run(cmd,["🍊","繁體中文"],name==="operations"?"43\n37\n30\n":output);
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

test("integer casts truncate at the target width and preserve signed minima",()=>{
  for(const value of [-0x100000001,-65537,-32768,-255,-129,-128,0,127,128,255,65535,0x80000000,0x1ffffffff]){
    expect(cast(value,"u8")).toBe(new Uint8Array([value])[0]);
    expect(cast(value,"i8")).toBe(new Int8Array([value])[0]);
    expect(cast(value,"u16")).toBe(new Uint16Array([value])[0]);
    expect(cast(value,"i16")).toBe(new Int16Array([value])[0]);
    expect(cast(value,"u32")).toBe(new Uint32Array([value])[0]);
    expect(cast(value,"i32")).toBe(new Int32Array([value])[0]);
  }
});

const library=`pub mod screen {
  #[cfg_attr(all(), link(name="c"))]
  unsafe extern "C" {
    pub fn printf(fmt:*const i8, ...) -> i32;
    pub fn exit(code:i32);
  }
}`;
const app=String.raw`#![no_main]
extern crate device;
use device::screen as console_io;

// 顯示參數個數 🍋
#[unsafe(no_mangle)]
extern "C" fn main(n:i32, words:*const *const u8)->i32 {
    unsafe {
        console_io::printf(b"%d%%\n\0" as *const u8 as *const i8, n);
    }
    7
}`;
async function fixture(source:string,provider:string,check:(render:(rs:string)=>string,dir:string)=>void|Promise<void>){
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-ffi-"));
  try{
    const src=join(dir,"src"),dest=join(dir,"output"),file=join(src,"app/src/main.rs");
    await Bun.write(join(src,"device/Cargo.toml"),'[package]\nname="device"\nedition="2024"');
    await Bun.write(join(src,"device/src/lib.rs"),provider);
    await Bun.write(join(src,"app/Cargo.toml"),'[package]\nname="sample"\nedition="2024"\n[dependencies]\ndevice={path="../device"}');
    await Bun.write(file,source);
    const index=moduleIndex(src,dest);
    const target=index.target(file),resolver=index.resolver(file,target,()=>undefined,true);
    await check(rs=>translate(rs,target,resolver),dir);
  }finally{rmSync(dir,{recursive:true,force:true});}
}

test("a renamed C module resolves by declaration and runs as both a JIT script and an AOT executable",async()=>{
  await fixture(app,library,async(render,dir)=>{
    const text=render(app);
    expect(text).toContain("libc as console_io");
    expect(text).toContain("// 顯示參數個數 🍋");
    expect(text).toContain("console_io.printf(");
    const entry=join(dir,"app.ts");
    await Bun.write(entry,text);
    const {probe,causes,log}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,"--tsconfig-override=output/tsconfig.json",entry],[probe]])
      run(cmd,["🦀","橙"],"3%\n",7);
    expect(()=>render(app.replace("unsafe {","{"))).toThrow("E0133");
    expect(()=>render(app.replace("%d%%","%s"))).toThrow();
    expect(()=>render(app.replace("\\0",""))).toThrow();
    expect(()=>render(app.replace(", n);",");"))).toThrow();
    expect(()=>render(app.replace("7\n}","words[0]\n}"))).toThrow();
  });
},60_000);

test("similar names, incompatible C declarations and symbol overrides cannot select a host function",async()=>{
  for(const bad of [
    library.replace('"c"','"other"'),library.replace('"C"','"system"'),
    library.replace("i8","u8"),library.replace(", ...",""),
    library.replace("pub fn printf",'#[link_name="emit"] pub fn printf'),
    library.replace("pub fn printf","fn printf"),
    "pub mod screen {pub fn printf() {}}"
  ])await fixture(app,bad,render=>expect(()=>render(app)).toThrow());
});
