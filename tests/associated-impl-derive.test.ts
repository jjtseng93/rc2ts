import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {moduleIndex} from "../src/modules";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {buildProbe} from "./native-audit";

const read=(file:string)=>readFileSync(file,"utf8");
const manifest=(name:string)=>'[package]\nname="'+name+'"\nversion="0.1.0"\nedition="2024"\n';

async function derived(dir:string,source:string){
  const root=join(dir,"compiler"),out=join(dir,"output"),library=join(dir,"sys");
  const file=join(root,"app/src/diagnostics.rs");
  const fixture:Record<string,string>={
    "../sys/core/Cargo.toml":manifest("core"),
    "../sys/core/src/lib.rs":"pub mod error {pub trait Error {}} pub mod option {pub enum Option<T> {Some(T),None}}",
    "../sys/alloc/Cargo.toml":manifest("alloc"),
    "../sys/alloc/src/lib.rs":"pub mod boxed {pub struct Box<T>(T);} pub mod vec { pub struct Vec<T>(T); } pub mod string { pub struct String {} }",
    "../sys/std/Cargo.toml":manifest("std")+'[dependencies]\ncore={path="../core"}\nalloc={path="../alloc"}',
    "../sys/std/src/lib.rs":"pub mod error {pub use core::error::Error;} pub mod io {pub struct Error;} pub mod path {pub struct Path; pub struct PathBuf;}"+
      "pub mod prelude {pub mod rust_2024 {pub use alloc::boxed::Box; pub use core::option::Option; pub use alloc::vec::Vec; pub use alloc::string::String;}}",
    "macros/Cargo.toml":manifest("rustc_macros")+'[lib]\nproc-macro=true\n',
    "macros/src/lib.rs":`#[proc_macro_derive(Diagnostic, attributes(diag, primary_span, note, help, suggestion, subdiagnostic))]
pub fn diagnostic() {}
#[proc_macro_derive(Subdiagnostic, attributes(note))]
pub fn subdiagnostic() {}`,
    "span/Cargo.toml":manifest("rustc_span"),
    "span/src/lib.rs":"mod code; mod sym; pub use code::Span; pub use sym::Symbol;",
    "span/src/code.rs":"pub struct Span(u64);",
    "span/src/sym.rs":"pub struct Symbol(u32);",
    "structures/Cargo.toml":manifest("rustc_structures"),
    "structures/src/lib.rs":"mod crate_type; pub use crate_type::CrateType;",
    "structures/src/crate_type.rs":"pub enum CrateType { Executable, Dylib }",
    "target/Cargo.toml":manifest("rustc_target"),
    "target/src/lib.rs":"pub mod spec;",
    "target/src/spec/mod.rs":"mod tuple; pub use tuple::TargetTuple;",
    "target/src/spec/tuple.rs":"pub enum TargetTuple { TargetTuple(String), TargetJson { tuple: String } }",
    "app/Cargo.toml":manifest("app")+'[dependencies]\nrustc_span={path="../span"}\nrustc_macros={path="../macros"}'+
      '\nrustc_structures={path="../structures"}\nrustc_target={path="../target"}',
    "app/src/lib.rs":"mod diagnostics;",
    "app/src/diagnostics.rs":source,
  };
  for(const [key,body] of Object.entries(fixture))await Bun.write(join(root,key),body);
  const index=moduleIndex(root,out,undefined,undefined,library),entry=index.target(file);
  const render=(rs:string)=>translate(rs,entry,index.resolver(file,entry,()=>undefined,true));
  const ts=render(source);
  await Bun.write(entry,ts);
  await index.writePaths(new Map([[file,ts]]));
  return {ts,out,entry,render};
}

test("derived records and unit classes retain registered attributes and named type identities",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-derived-"));
  try{
    const rs=read(join(import.meta.dir,"../compiler/rustc_incremental/src/diagnostics.rs"));
    const {ts,entry,out,render}=await derived(dir,rs);
    expect(similarity(rs,ts)).toBeGreaterThanOrEqual(.6);
    expect(ts).toContain('from "./@diagnostics";');
    expect(ts).toContain("export interface AssertionAuto<$a>");
    expect(ts).toContain("from: ref<Path, $a>,");
    expect(ts).toContain("err: std.io.Error,");
    expect(ts).toContain("export class AssertLoaded {}");
    for(const attr of ["derive","diag","primary_span","note","help"]){
      const token="#["+attr;
      expect(ts.split("// "+token).length).toBe(rs.split(token).length);
    }
    const declarations=read(join(out,"app/src/@diagnostics.d.ts"));
    expect(declarations).toContain('export type { Diagnostic } from "rustc_macros::Diagnostic";');
    expect(ts).toContain('import type { Span, Symbol } from "types/rustc_span";');
    expect(declarations).not.toContain("Symbol");
    expect(declarations).toContain('export type * as std from "sysroot-std";');
    expect(declarations).toContain('export type { str, ref, bool } from "@rc2ts/compat";');
    const bun=new Bun.Transpiler({loader:"ts",trimUnusedImports:true});
    expect(bun.scan(ts).imports).toEqual([]);
    expect(()=>render(rs.replace("#[primary_span]","#[unknown]"))).toThrow("未由目前 derive");
    expect(render(rs.replace('#[diag("OK")]','#[diag("通過 🌿")]'))).toContain('// #[diag("通過 🌿")]');
    expect(render(rs.replace("struct AssertLoaded;","struct 載入紀錄完成;"))).toContain("export class 載入紀錄完成 {}");
    const probeFile=join(dir,"use.ts");
    await Bun.write(probeFile,`import { AssertLoaded, AssertNotLoaded } from "./output/app/src/diagnostics";
const item = new AssertLoaded();
console.log(item instanceof AssertLoaded, item instanceof AssertNotLoaded);`);
    const config=join(out,"tsconfig.json");
    const direct=buildProbe(dir,entry,config);
    expect(direct.causes,direct.log).toBe(0);
    const combined=buildProbe(dir,probeFile,config);
    expect(combined.causes,combined.log).toBe(0);
    for(const cmd of [[process.execPath,probeFile],[combined.probe]]){
      const child=Bun.spawnSync(cmd,{cwd:dir});
      expect(child.exitCode,child.stderr.toString()).toBe(0);
      expect(child.stdout.toString()).toBe("true false\n");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

test("registered field options retain every argument and do not alter unit class behaviour",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-options-"));
  try{
    const rs=read(join(import.meta.dir,"../compiler/rustc_interface/src/diagnostics.rs"));
    const {ts,entry,out,render}=await derived(dir,rs);
    expect(similarity(rs,ts)).toBeGreaterThanOrEqual(.6);
    expect(ts).toContain('import type { io, Path, Diagnostic, Span, Symbol, CrateType, str, Vec, ref, bool } from "./@diagnostics";');
    expect(ts).toContain('import type { TargetTuple } from "rustc_target::spec::TargetTuple";');
    expect(ts).toContain('export interface EmojiIdentifier');
    expect(ts).toContain('spans: Vec<Span>,');
    expect(ts).toContain('// #[suggestion("try using their name instead",code="{ferris_fix}",applicability="maybe-incorrect")]');
    expect(ts).toContain("error: io.Error,");
    const forwarding=read(join(out,"app/src/@diagnostics.d.ts"));
    expect(forwarding).toContain('export type * as io from "sysroot-std/io";');
    expect(forwarding).not.toContain("TargetTuple");
    expect(forwarding).toContain('export type { Span, Symbol } from "types/rustc_span";');
    const unicode=render(rs.replace('code = "{ferris_fix}"','code = r#"🌿 中文\n下一行"#')
      .replace('applicability = "maybe-incorrect"','applicability = "maybe-incorrect",'));
    expect(unicode).toContain('code=r#"🌿 中文\n// 下一行"#');
    const bun=new Bun.Transpiler({loader:"ts",trimUnusedImports:true});
    expect(bun.transformSync(unicode)).toBe(bun.transformSync(ts));
    expect(()=>render(rs.replace('applicability = "maybe-incorrect"','code = "duplicate"'))).toThrow("重複");
    expect(()=>render(rs.replace('code = "{ferris_fix}"','code = compute()'))).toThrow();
    expect(()=>render(rs.replace("#[suggestion(","#[unknown("))).toThrow("未由目前 derive");
    const config=join(out,"tsconfig.json"),direct=buildProbe(dir,entry,config);
    expect(direct.causes,direct.log).toBe(0);
    const probeFile=join(dir,"load.ts");
    await Bun.write(probeFile,`import { MixedBinCrate, TempsDirError } from "./output/app/src/diagnostics";
const item = new MixedBinCrate();
console.log(item instanceof MixedBinCrate, item instanceof TempsDirError);`);
    const combined=buildProbe(dir,probeFile,config);
    expect(combined.causes,combined.log).toBe(0);
    for(const cmd of [[process.execPath,probeFile],[combined.probe]]){
      const child=Bun.spawnSync(cmd,{cwd:dir});
      expect(child.exitCode,child.stderr.toString()).toBe(0);
      expect(child.stdout.toString()).toBe("true false\n");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

test("qualified sysroot paths and a boxed error trait share checked module reexports",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-dyn-"));
  try{
    const rs=read(join(import.meta.dir,"../compiler/rustc_driver_impl/src/diagnostics.rs"));
    const {ts,entry,out,render}=await derived(dir,rs);
    expect(similarity(rs,ts)).toBeGreaterThanOrEqual(.6);
    expect(ts).toContain("error: std.io.Error,");
    expect(ts).toContain("file: ref<std.path.Path, $a>,");
    expect(ts).toContain("path: std.path.PathBuf,");
    expect(ts).toContain("env_var: Option<IcePathErrorEnv>,");
    expect(ts).toContain("error: Box<Error>,");
    expect(ts).toContain("// #[subdiagnostic]");
    const types=read(join(out,"app/src/@diagnostics.d.ts"));
    expect(types).toContain('export type { Error } from "sysroot-std/error";');
    expect(types).toContain('export type * as std from "sysroot-std";');
    const config=join(out,"tsconfig.json");
    const {paths}=JSON.parse(read(config)).compilerOptions;
    const declaration=(id:string)=>read(join(out,paths[id][0]));
    expect(declaration("sysroot-std")).toContain('export type * as io from "sysroot-std/io";');
    expect(declaration("sysroot-std")).toContain('export type * as path from "sysroot-std/path";');
    expect(declaration("sysroot-std/error")).toContain('"type:sysroot-core::error::Error"');
    expect(declaration("sysroot-std/io")).toContain('"type:sysroot-std::io::Error"');
    expect(()=>render(rs.replace("use std::error::Error","use std::io::Error"))).toThrow("無法確認裝箱型別");
    expect(()=>render(rs.replace("Box<dyn Error>","Box<dyn Error + Send>"))).toThrow();
    expect(()=>render(rs.replace("Box<dyn Error>,","Box<dyn Error>, pub bare: Error,"))).toThrow();
    expect(()=>render(rs.replace("UnstableFeatureUsage {","UnstableFeatureUsage<Error> {"))).toThrow();
    expect(()=>render(rs.replace("UnstableFeatureUsage {","UnstableFeatureUsage<Box> {"))).toThrow();
    const alias=render(rs.replace("std::error::Error;","std::error::Error as Failure;").replace("dyn Error","dyn Failure"));
    expect(alias).toContain("error: Box<Failure>,");
    const direct=buildProbe(dir,entry,config);
    expect(direct.causes,direct.log).toBe(0);
    const probeFile=join(dir,"run.ts");
    await Bun.write(probeFile,`import { Ice, RLinkWrongFileType } from "./output/app/src/diagnostics";
const item = new Ice();
console.log(item instanceof Ice, item instanceof RLinkWrongFileType);`);
    const combined=buildProbe(dir,probeFile,config);
    expect(combined.causes,combined.log).toBe(0);
    for(const cmd of [[process.execPath,probeFile],[combined.probe]]){
      const child=Bun.spawnSync(cmd,{cwd:dir});
      expect(child.exitCode,child.stderr.toString()).toBe(0);
      expect(child.stdout.toString()).toBe("true false\n");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);
