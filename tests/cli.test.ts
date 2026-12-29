import {withoutNativeLibrary} from "../src/argument-prelude";
import {expect,test} from "bun:test";
import {mkdtempSync,readdirSync,renameSync,rmSync,symlinkSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import pkg from "../package.json";
import {parseDemo} from "../src/demos";
import {compileRust} from "../src/rustc";
import {similarity} from "../src/similarity";
import {buildProbe} from "./native-audit";

const entry=resolve(import.meta.dir,"..",pkg.bin.rustc);
const input=resolve(import.meta.dir,"../tests/fixtures/hello.rs");
const fixture=()=>mkdtempSync(join(tmpdir(),"rustc-cli-"));
async function readmeHello(){
  const readme=await Bun.file(resolve(import.meta.dir,"../README.md")).text();
  const sample=readme.match(/```rust\n(\/\/ hello\.rs\n[\s\S]*?)```/)?.[1];
  if(!sample)throw Error("missing README hello.rs example");
  return sample;
}
const greeting="臺灣👩🏽‍💻 e\u0301 🇹🇼 /// /* 🧑‍🚀 */";
const escaped=greeting.replace("👩🏽‍💻","\\u{1F469}\\u{1f3fd}\\u{200d}\\u{1f4bb}").replace("🇹🇼","\\u{1f1f9}\\u{1f1fc}");
const commented=[
  "// hello.rs", "//! 模組 🇹🇼", "/*! 內層 /* 巢狀 */ */", "/// main", "/** 👪 */",
  "fn/**/main(/* 🦀 */) {", "//! 說明", "/*! 測試 */", "//// 分隔", "/*** 普通 */",
  "/// 輸出", "/** 👨‍👩‍👧‍👦 */", 'println/*doc*/! ( // /*',
  '"'+escaped+'" /* */ ) ;', "} // EOF",
].join("\r\n");

function run(cwd:string,args:string[],stdin="",success=true){
  const result=Bun.spawnSync([process.execPath,entry,...args],{cwd,stdin:Buffer.from(stdin)});
  if(success && result.exitCode)throw Error(result.stderr.toString());
  expect(result.exitCode===0).toBe(success);
  return (success?result.stdout:result.stderr).toString();
}

const documents=[
  ["--docs-dev","DEVELOPMENT.md"],
  ["--docs-trans","TRANSPILE.md"],
  ["--docs-roadmap","ROADMAP.md"],
  ["--docs-notice","NOTICE.md"],
];
async function checkDocs(read:(option:string)=>string){
  for(const [option,name] of documents){
    const text=await Bun.file(resolve(import.meta.dir,"..",name)).text();
    const expected=Bun.markdown?.ansi?.(text,{hyperlinks:true})??text;
    const output=read(option);
    expect(output).toMatch(/\x1b\[[0-9;]*3[0-7]m/);
    expect(output).toBe(expected.endsWith("\n")?expected:expected+"\n");
  }
  const licenses=read("--docs-license");
  expect(licenses).toMatch(/\x1b\[[0-9;]*3[0-7]m/);
  for(const name of ["LICENSE","LICENSE-RUST/LICENSE-MIT","LICENSE-RUST/LICENSE-APACHE",
    "LICENSE-RUST/object-0.39.1/LICENSE-MIT","LICENSE-RUST/rustc-hash-2.1.4/LICENSE-MIT"]){
    expect(licenses).toContain((await Bun.file(resolve(import.meta.dir,"..",name)).text()).trimEnd());
  }
}

function checkStdin(ts:string,cwd:string){
  const result=Bun.spawnSync([process.execPath,"-"],{cwd,stdin:Buffer.from(ts),timeout:3000});
  expect(result.exitCode).toBe(0);
  expect(result.stderr.length).toBe(0);
  expect(result.stdout.toString()).toBe("fib(20) = 6765\ngcd(1071, 462) = 21\n");
}

test("root bin renders the packaged README and information flags outside the repository",async()=>{
  const cwd=fixture();
  try{
    expect(entry).toBe(resolve(import.meta.dir,"../rustc.ts"));
    const readme=await Bun.file(resolve(import.meta.dir,"../README.md")).text();
    const rendered=Bun.markdown?.ansi?.(readme,{hyperlinks:true})??readme;
    expect(run(cwd,["--readme"])).toBe(rendered.endsWith("\n")?rendered:rendered+"\n");
    const piped=Bun.spawnSync([process.execPath,entry,"--docs"],{cwd,env:{...process.env,TERM:"dumb",NO_COLOR:"1"}});
    expect(piped.stdout.toString()).toMatch(/\x1b\[[0-9;]*3[0-7]m/);
    expect(piped.stdout.toString()).toBe(run(cwd,["--readme"]));
    await checkDocs(option=>run(cwd,[option]));
    expect(run(cwd,["--docs-unknown"],"",false)).toContain("unknown document");
    expect(run(cwd,["--help"])).toContain("--emit");
    expect(run(cwd,["-h"])).toBe(run(cwd,[]));
    for(const flag of ["-V","--version"]){
      const version=run(cwd,[flag]);
      expect(version).toContain("Compiler: Bun JIT");
      expect(version).toContain("Clang: "+(Bun.which("clang")??Bun.which("clang-19")??"not found in PATH"));
      for(const value of [pkg.name,pkg.version,Bun.version,process.platform+"/"+process.arch])expect(version).toContain(value);
    }
    expect(run(cwd,["-vV"])).toContain("host: "+run(cwd,["--print=host-tuple"]).trim());
    expect(run(cwd,["--explain","E0004"])).toContain("match expression");
  }finally{rmSync(cwd,{recursive:true,force:true});}
},20000);

async function checkDemos(cwd:string,cmd:string[]){
  const dir=resolve(import.meta.dir,"../examples");
  const files=readdirSync(dir).filter(file=>file.endsWith(".rs")).sort();
  const before=readdirSync(cwd);
  function demo(...args:string[]){
    const result=Bun.spawnSync([...cmd,...args],{cwd,env:{...process.env,PATH:""}});
    expect(result.exitCode).toBe(0);
    expect(result.stderr.length).toBe(0);
    return result.stdout;
  }
  const list=demo("--demo-list").toString();
  const readme=await Bun.file(resolve(import.meta.dir,"../README.md")).text();
  for(const file of files){
    const name=file.slice(0,-3),flag="--demo-"+name;
    const spec=parseDemo(await Bun.file(join(dir,file)).text());
    const line=list.split("\n").find(row=>row.startsWith(flag+"  examples/"+file));
    expect(line,file).toBeDefined();
    if(spec){
      expect(line).toContain(spec.description);
      const args=spec.defaults??spec.usage;
      if(args)expect(line).toContain("["+args+"]");
      expect(line).toContain(spec.cases[0].stdout.replace(/\r?\n$/,"").replace(/\r?\n/g," / ")||"(empty)");
    }
    // Cross-check documented rows without making README a registry.
    if(readme.includes("| `"+name+"` | `")){
      expect(spec,file).toBeDefined();
      expect(readme).toContain("| `"+name+"` | `"+(spec!.defaults??spec!.usage)+"` | "+spec!.description+" |");
    }
    expect(demo(flag).equals(await Bun.file(join(dir,file)).bytes())).toBeTrue();
  }
  expect(list.trimEnd().split("\n")).toHaveLength(files.length);
  expect(list).not.toContain(".ts");
  expect(demo("--demo")).toEqual(demo("--demo-hello"));
  for(const args of [["--demo-missing"],["--demo-../rustc"],["--demo-hello","-o","copy.rs"],["--demo-check","extra"]]){
    const result=Bun.spawnSync([...cmd,...args],{cwd});
    expect(result.exitCode).toBe(1);
    expect(result.stdout.length).toBe(0);
    expect(result.stderr.toString()).toContain("error:");
  }
  expect(readdirSync(cwd)).toEqual(before);
}

test("demo flags print the exact Rust sources without writing in cwd",async()=>{
  const cwd=fixture();
  try{
    await checkDemos(cwd,[process.execPath,entry]);
    const source=run(cwd,["--demo-control_flow"]);
    checkStdin(run(cwd,["-","--emit=ts=-"],source),cwd);
    expect(run(cwd,["-","--emit=llvm-ir=-"],source)).toContain('define internal i32 @"crate::fib"');
  }finally{rmSync(cwd,{recursive:true,force:true});}
},20000);

test("TS, MIR and LLVM outputs dispatch independently and allow stdout",async()=>{
  const cwd=fixture();
  try{
    const ir=await compileRust(input)+"\n";
    expect(run(cwd,[input,"--emit=llvm-ir=-"])).toBe(ir);
    expect(run(cwd,["--emit","llvm-ir","-o","-","-"],await Bun.file(input).text())).toBe(ir);
    expect(run(cwd,[input,"--emit=ts=-"])).toBe(await Bun.file(resolve(import.meta.dir,"../tests/fixtures/hello.ts")).text());
    run(cwd,[input,"--emit=ts,llvm-ir","--emit","mir,dep-info,metadata","--out-dir","artifacts"]);
    const output=(file:string)=>Bun.file(join(cwd,"artifacts",file));
    expect(await output("hello.ll").text()).toBe(ir);
    expect(await output("hello.ts").text()).toContain("console.log");
    expect(await output("hello.mir").text()).toContain("_print(move _3)");
    expect(await output("hello.d").text()).toContain(input);
    expect(await output("libhello.rmeta").exists()).toBeTrue();
    expect(run(cwd,["--print=crate-name","foo-bar.rs"])).toBe("foo_bar\n");
    expect(run(cwd,[input,"--crate-name","changed","--print","file-names"])).toStartWith("changed");
    expect(run(cwd,["--emit=bogus",input],"",false)).toContain("unknown emission");
    expect(run(cwd,["--emit=llvm-ir","--arch=x64",input],"",false)).toContain("--emit=ts");
    const src=join(cwd,"original.rs");
    await Bun.write(src,"fn main() {}");
    symlinkSync(src,join(cwd,"alias.ll"));
    expect(run(cwd,[src,"--emit=llvm-ir","-o","alias.ll"],"",false)).toContain("overwrite");
    expect(await Bun.file(src).text()).toBe("fn main() {}");
  }finally{rmSync(cwd,{recursive:true,force:true});}
},20000);

async function mixedTree(cwd:string,cmd:string[]){
  const file=(name:string)=>join(cwd,"mixed-tree",name+".rs");
  await Bun.write(file("a"),"pub struct A;");
  for(let i=0;i<19;i++)await Bun.write(file("batch"+i),
    "pub enum SequenceNumber"+i+" { FirstSequenceNumber, LastSequenceNumber }");
  await Bun.write(file("broken"),"fn missing( {");
  const output=(name:string)=>Bun.file(join(cwd,"translated",name+".ts"));
  const run=(flags:string[])=>Bun.spawnSync([...cmd,"mixed-tree","--emit=ts","--out-dir","translated",...flags],{cwd});
  const stopped=run([]);
  expect(stopped.exitCode).toBe(1);
  expect(stopped.stderr.toString()).toContain("低於 60%");
  expect(await output("batch0").exists()).toBe(false);
  const more=run(["--keep-going"]);
  expect(more.exitCode).toBe(1);
  expect(more.stderr.toString()).toContain("a.rs");
  expect(more.stderr.toString()).toContain("低於 60%");
  expect(more.stderr.toString()).toContain("broken.rs");
  expect(more.stdout.toString()).toContain("成功 19");
  expect(await output("a").exists()).toBe(false);
  expect(await output("broken").exists()).toBe(false);
  for(let i=0;i<19;i++)expect(await output("batch"+i).text()).toContain("SequenceNumber"+i);
}

test("--keep-going reports low scores and translates independent TS modules",async()=>{
  const cwd=fixture();
  try{
    await mixedTree(cwd,[process.execPath,entry]);
    expect(run(cwd,["--keep-going","--emit=ts",input],"",false)).toContain("directory");
    expect(run(cwd,["--keep-going","--emit=llvm-ir",input],"",false)).toContain("--emit=ts");
    expect(run(cwd,["--keep-going","--emit=ts","-"],"",false)).toContain("directory");
  }finally{rmSync(cwd,{recursive:true,force:true});}
});

test("--keep-going excludes dependencies of rejected files, including stale output",async()=>{
  const cwd=fixture();
  try{
    await Bun.write(join(cwd,"crate/Cargo.toml"),'[package]\nname="demo"\nedition="2024"');
    const source=(name:string,rs:string)=>Bun.write(join(cwd,"crate/src",name+".rs"),rs);
    await source("lib","pub mod markers; pub mod healthy; pub mod bad;");
    await source("markers","pub struct A;");
    await source("bad","use crate::markers::A;pub fn create_and_use_named_marker() -> A { A }");
    await source("healthy","pub enum ExampleState { OpenBoundary, ClosedBoundary, Eof }");
    await Bun.write(join(cwd,"output/src/markers.ts"),"// Generated by rc2ts.\nexport class A {}");
    const err=run(cwd,["crate","--emit=ts","--keep-going"],"",false);
    expect(err).toContain("bad.rs：依賴未翻譯");
    expect(err).toContain("低於 60%");
    expect(readdirSync(join(cwd,"output/src"))).toEqual(["healthy.ts"]);
  }finally{rmSync(cwd,{recursive:true,force:true});}
});

test("TS mode accepts compiler trees and mirrors paths",async()=>{
  const cwd=fixture();
  try{
    await Bun.write(join(cwd,"compiler/app/src/main.rs"),'fn main(){println!("verify the mirrored compiler directory structure");}');
    run(cwd,["compiler/","--emit=ts","--arch=x64","--out-dir","output"]);
    expect(await Bun.file(join(cwd,"output/app/src/main.ts")).text()).toContain("console.log");
  }finally{rmSync(cwd,{recursive:true,force:true});}
});

test("signed arithmetic agrees across emitted TypeScript, Native AOT and linked LLVM",async()=>{
  const cwd=fixture();
  const source=`fn main() {
    let dividend = -17;
    let divisor = 3;
    let sum = dividend + divisor;
    let difference = dividend - divisor;
    let product = dividend * divisor;
    let quotient = dividend / divisor;
    let remainder = dividend % divisor;
    println!("🧮 {} {} {} {} {}", sum, difference, product, quotient, remainder);
}`;
  try {
    const link=Bun.which("clang") || Bun.which("clang-19");
    await Bun.write(join(cwd,"calculations.rs"),source);
    run(cwd,["calculations.rs","--emit=ts,llvm-ir"+(link?",link":"")]);
    const file=join(cwd,"calculations.ts");
    expect(similarity(source,await Bun.file(file).text())).toBeGreaterThanOrEqual(0.6);
    expect(Bun.file(join(cwd,"calculations.ll")).size).toBeGreaterThan(0);
    const {causes,probe}=buildProbe(cwd,file,null);
    expect(causes).toBe(0);
    const commands=[[process.execPath,file],[probe]];
    if(link)commands.push([join(cwd,process.platform==="win32"?"calculations.exe":"calculations")]);
    for(const cmd of commands){
      const child=Bun.spawnSync(cmd,{cwd});
      expect(child.exitCode).toBe(0);
      expect(child.stdout.toString()).toBe("🧮 -14 -20 -51 -5 -2\n");
    }
  } finally {rmSync(cwd,{recursive:true,force:true});}
},30000);

test.skipIf(!Bun.which("clang") && !Bun.which("clang-19"))("default link, codegen flags, target selection and multiple native outputs",async()=>{
  const cwd=fixture();
  try{
    expect(run(cwd,[input])).toBe("");
    const hello=Bun.spawnSync([join(cwd,"hello")]);
    expect(hello.exitCode).toBe(0);
    expect(hello.stdout.toString()).toBe("Hello, world!\n");
    run(cwd,[input,"-O","--edition=2024","--crate-type=bin","--emit=obj,asm,llvm-bc","-Cextra-filename=-opt"]);
    for(const ext of ["o","s","bc"])expect(Bun.file(join(cwd,"hello-opt."+ext)).size).toBeGreaterThan(0);
    for(const arch of ["x86_64","aarch64"]){
      const ir=run(cwd,[input,"--target",arch+"-unknown-linux-gnu","--emit=llvm-ir","-o","-"]);
      expect(ir).toContain('target triple = "'+arch);
    }
  }finally{rmSync(cwd,{recursive:true,force:true});}
},20000);

test("README, mixed Unicode comments and comment errors use the CLI emit paths",async()=>{
  const cwd=fixture();
  try{
    await Bun.write(join(cwd,"hello.rs"),await readmeHello());
    for(const [kind,ext] of [["llvm-ir","ll"],["ts","ts"]]){
      const out="hello."+ext;
      run(cwd,["hello.rs","--emit="+kind,"-o",out]);
      expect(await Bun.file(join(cwd,out)).text()).toBe(run(cwd,[input,"--emit="+kind+"=-"]));
    }
    await Bun.write(join(cwd,"plain.rs"),"fn main(){println!("+JSON.stringify(greeting)+");}");
    run(cwd,["-","--emit=ts,llvm-ir"],commented);
    for(const [kind,ext] of [["llvm-ir","ll"],["ts","ts"]]){
      const emitted=await Bun.file(join(cwd,"rust_out."+ext)).text();
      expect(emitted).toBe(run(cwd,["plain.rs","--emit="+kind+"=-"]));
    }
    const js=Bun.spawnSync([process.execPath,"rust_out.ts"],{cwd});
    expect(js.exitCode).toBe(0);
    expect(js.stdout.equals(Buffer.from(greeting+"\n"))).toBeTrue();
    const broken="fn main(){} /* 👩🏽‍💻 /* nested */";
    expect(run(cwd,["-","--emit=llvm-ir","-o","bad.ll"],broken,false)).toContain("E0758");
    expect(run(cwd,["-","--emit=ts","-o","bad.ts"],broken,false)).toContain("未結束");
    expect(run(cwd,["-","--emit=llvm-ir","-o","bad.ll"],"fn main() { /// 🦀\n}",false)).toContain("E0585");
    expect(readdirSync(cwd).filter(name=>name.startsWith("bad."))).toEqual([]);
  }finally{rmSync(cwd,{recursive:true,force:true});}
},20000);

test("Native AOT builds a relocatable rustc in cwd with embedded docs",async()=>{
  const cwd=fixture(),other=fixture();
  try{
    expect(run(cwd,["--help"])).toContain("--build-aot");
    expect(run(cwd,["--build-aot",input],"",false)).toContain("alone");
    const name=process.platform==="win32"?"rustc.exe":"rustc";
    const dest=join(cwd,name);
    await Bun.write(dest,"previous build");
    const built=Bun.spawnSync([process.execPath,entry,"--build-aot"],{cwd});
    expect(built.exitCode,built.stderr.toString()).toBe(0);
    expect(built.stderr.toString()).toContain("will replace "+dest);
    expect(readdirSync(cwd)).toEqual([name]);
    const bin=join(other,name);
    renameSync(join(cwd,name),bin);
    const native=(...args:string[])=>{
      const result=Bun.spawnSync([bin,...args],{cwd:other,env:{...process.env,PATH:""}});
      if(result.exitCode!==0)throw Error(result.stderr.toString());
      return result.stdout.toString();
    };
    await mixedTree(other,[bin]);
    await checkDemos(other,[bin]);
    const version=native("--version");
    expect(version).toContain("Version: "+pkg.version);
    expect(version).toContain("Compiler: Native AOT");
    expect(version).toContain("Clang: not found in PATH");
    expect(native("-vV")).toContain("host: "+native("--print=host-tuple").trim());
    await checkDocs(native);
    const ts=Bun.spawnSync([bin,"-","--emit=ts=-"],{cwd:other,stdin:Buffer.from(native("--demo-control_flow")),env:{...process.env,PATH:""}});
    expect(ts.exitCode).toBe(0);
    checkStdin(ts.stdout.toString(),other);
    expect(native("--readme")).toBe(run(cwd,["--readme"]));
    expect(native("--explain","E0004")).toBe(run(cwd,["--explain","E0004"]));
    expect(native("--help")).not.toContain("--build-aot");
    expect(native("--help")).not.toContain("--demo-check");
    const check=Bun.spawnSync([bin,"--demo-check"],{cwd:other});
    expect(check.exitCode).toBe(1);
    expect(check.stderr.toString()).toContain("SKIP --demo-check");
    await Bun.write(join(other,"hello.rs"),await readmeHello());
    expect(native("hello.rs","--emit=llvm-ir=-")).toBe(await compileRust(input)+"\n");
    expect(native("hello.rs","--emit=ts=-")).toBe(run(cwd,[input,"--emit=ts=-"]));
    await Bun.write(join(other,"arithmetic.rs"),Bun.file(resolve(import.meta.dir,"../examples/arithmetic.rs")));
    const arithmetic=run(other,["arithmetic.rs","--emit=ts=-"]);
    expect(native("arithmetic.rs","--emit=ts=-")).toBe(arithmetic);
    native("arithmetic.rs","--emit=ts,mir,llvm-ir");
    expect(await Bun.file(join(other,"arithmetic.ts")).text()).toBe(arithmetic);
    const sum=Bun.spawnSync([process.execPath,"arithmetic.ts"],{cwd:other});
    expect(sum.exitCode).toBe(0);
    expect(sum.stdout.toString()).toBe("30\n");
    await Bun.write(join(other,"powers.rs"),`fn main() {
      let base: i32 = 2;
      let gain = 2.3f32.powi(2);
      println!("🧮 {} {} {}", base.pow(3), 2.0f64.powi(-2), gain);
    }`);
    native("powers.rs","--emit=ts");
    expect(await Bun.file(join(other,"powers.ts")).text()).toBe(run(other,["powers.rs","--emit=ts=-"]));
    const powers=Bun.spawnSync([process.execPath,"powers.ts"],{cwd:other});
    expect(powers.exitCode).toBe(0);
    expect(powers.stdout.toString()).toBe("🧮 8 0.25 5.29\n");
    await Bun.write(join(other,"mixed.rs"),`fn main() {
      /* 🦀 */ let mut 金額 = 15u32;
      金額 *= 2;
      let x: f64 = 8.25 % 3.0;
      let ok = 金額 >= 30 && x <= 2.25;
      let label = "🚀成功";
      println!("{label:.1} {金額} {x:.2} {ok}");
    }`);
    await Bun.write(join(other,"control_flow.rs"),Bun.file(resolve(import.meta.dir,"../examples/control_flow.rs")));
    const flowSrc=await Bun.file(join(other,"control_flow.rs")).text();
    const flowFile=join(other,"control_flow.ts");
    native("control_flow.rs","--emit=ts,mir,llvm-ir");
    const flow=await Bun.file(flowFile).text();
    expect(flow).toBe(run(other,["control_flow.rs","--emit=ts=-"]));
    expect(similarity(flowSrc,withoutNativeLibrary(flow))).toBeGreaterThanOrEqual(0.6);
    const compiled=buildProbe(other,flowFile,null);
    expect(compiled.causes).toBe(0);
    for(const cmd of [[process.execPath,flowFile],[compiled.probe]]){
      const result=Bun.spawnSync(cmd,{cwd:other,timeout:3000});
      const custom=Bun.spawnSync([...cmd,"47","48","18"],{cwd:other,timeout:3000});
      expect(custom.exitCode).toBe(0);
      expect(custom.stdout.toString()).toBe("fib(47) = 2971215073\ngcd(48, 18) = 6\n");
      expect(result.exitCode).toBe(0);
      expect(result.stdout.toString()).toBe("fib(20) = 6765\ngcd(1071, 462) = 21\n");
    }
    for(const source of ["arithmetic.rs","mixed.rs","control_flow.rs"]){
      for(const emit of ["--emit=mir=-","--emit=llvm-ir=-"]){
        expect(native(source,emit)).toBe(run(other,[source,emit]));
      }
    }
    await Bun.write(join(other,"bad.rs"),'fn main(){let a=10;let b=false;println!("{}",a+b);}');
    expect(()=>native("bad.rs","--emit=llvm-ir")).toThrow("E0277");
    await Bun.write(join(other,"bad.rs"),'fn main(){let x: u8 = 255;let _ = x+1;}');
    expect(()=>native("bad.rs","--emit=mir")).toThrow("arithmetic_overflow");
    expect(await Bun.file(join(other,"bad.mir")).exists()).toBeFalse();
    await Bun.write(join(other,"doc.rs"),commented);
    native("doc.rs","--emit=ts,llvm-ir");
    for(const [kind,ext] of [["llvm-ir","ll"],["ts","ts"]]){
      expect(await Bun.file(join(other,"doc."+ext)).text()).toBe(run(other,["doc.rs","--emit="+kind+"=-"]));
    }
    const js=Bun.spawnSync([process.execPath,"doc.ts"],{cwd:other});
    expect(js.exitCode).toBe(0);
    expect(js.stdout.equals(Buffer.from(greeting+"\n"))).toBeTrue();
    await Bun.write(join(other,"bad.rs"),"fn main() { /*! ✋🏽");
    expect(()=>native("bad.rs","--emit=llvm-ir")).toThrow("E0758");
    expect(()=>native("bad.rs","--emit=ts")).toThrow("未結束");
    await Bun.write(join(other,"bad.rs"),Buffer.concat([Buffer.from("// "),Buffer.of(255),Buffer.from("\nfn main(){}")]));
    for(const kind of ["ts","llvm-ir"])expect(()=>native("bad.rs","--emit="+kind)).toThrow("invalid UTF-8");
    expect(await Bun.file(join(other,"bad.ll")).exists()).toBeFalse();
    expect(await Bun.file(join(other,"bad.ts")).exists()).toBeFalse();
    if(Bun.which("clang") || Bun.which("clang-19")){
      expect(Bun.spawnSync([bin,"hello.rs"],{cwd:other}).exitCode).toBe(0);
      expect(Bun.spawnSync([join(other,"hello")]).stdout.toString()).toBe("Hello, world!\n");
      expect(Bun.spawnSync([bin,"doc.rs"],{cwd:other}).exitCode).toBe(0);
      const exe=Bun.spawnSync([join(other,"doc")]);
      expect(exe.exitCode).toBe(0);
      expect(exe.stdout.equals(js.stdout)).toBeTrue();
      for(const [name,expected] of [["control_flow","fib(20) = 6765\ngcd(1071, 462) = 21\n"],["arithmetic","30\n"],["mixed","🚀 30 2.25 true\n"]]){
        const build=Bun.spawnSync([bin,name+".rs"],{cwd:other});
        if(build.exitCode)throw Error(build.stderr.toString());
        const result=Bun.spawnSync([join(other,name)]);
        expect(result.exitCode).toBe(0);
        expect(result.stdout.toString()).toBe(expected);
      }
    }
  }finally{
    rmSync(cwd,{recursive:true,force:true});
    rmSync(other,{recursive:true,force:true});
  }
},60000);
