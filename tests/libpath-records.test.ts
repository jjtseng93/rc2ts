import {expect,test} from "bun:test";
import {mkdirSync,mkdtempSync,readFileSync,rmdirSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {BytePath} from "../src/host-tool";
import {PathKind,PathKindImpl,SearchPath} from "../output/rustc_session/src/search_paths";
import {buildProbe} from "./native-audit";

const root=resolve(import.meta.dir,"..");
const read=(path:string)=>readFileSync(join(root,path),"utf8");
const rust=read("compiler/rustc_session/src/search_paths.rs");
const library=read("compiler/rustc_target/src/lib.rs");
const files=read("compiler/rustc_session/src/filesearch.rs");

test("resolve path constructors and selected directory helpers from their own source",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-search-"));
  try{
    const src=join(dir,"src"),sys=join(dir,"sys"),out=join(dir,"out"),file=join(src,"driver/src/options.rs");
    async function pkg(base:string,name:string,code:string,extra=""){
      await Bun.write(join(base,"Cargo.toml"),'[package]\nname="'+name+'"\nedition="2024"\n'+extra);
      await Bun.write(join(base,"src/lib.rs"),code);
    }
    await pkg(join(sys,"core"),"core","");
    await pkg(join(sys,"alloc"),"alloc","pub mod borrow {pub enum Cow{}} pub mod rcs {pub mod arc{pub struct Arc<T>{}}}");
    await pkg(join(sys,"std"),"std",`pub use alloc::borrow;
      pub mod path {pub struct Path;pub struct PathBuf;}
      pub mod sync {pub use alloc::rcs::arc::Arc;}`,'[dependencies]\nalloc={path="../alloc"}');
    await pkg(join(src,"macros"),"rustc_macros",["StableHash","Encodable","Decodable"]
      .map(v=>"#[proc_macro_derive("+v+")] pub fn derive_"+v+"(){}").join("\n"),'[lib]\nproc-macro=true');
    await pkg(join(src,"driver"),"sample",`
      pub mod options;mod filesearch;
      pub struct EarlyDiagCtxt;pub struct Message;
      impl From<&'static str> for Message{fn from(s:&'static str)->Self{Message}}
      impl EarlyDiagCtxt {pub fn early_fatal(&self,s:impl Into<Message>)->!{panic!()}}`,
      '[dependencies]\nrustc_macros={path="../macros"}\nrustc_target={path="../target"}');
    await Bun.write(join(src,"target/src/spec.rs"),'pub enum TargetTuple{Txt} impl TargetTuple{pub fn tuple(&self)->&str{"abc"}}');
    const target=`pub mod spec;use std::path::{Path,PathBuf};`+
      library.slice(library.indexOf("const RUST_LIB_DIR"),library.indexOf("macro_rules! target_spec_enum"));
    const helper="use std::path::{Path,PathBuf};"+
      files.slice(files.indexOf("pub fn make_target_lib_path"),files.indexOf("pub fn make_target_bin_path"));
    async function build(rs=rust,api=helper,t=target,arch="arm64",env=new Map<string,string>()){
      await pkg(join(src,"target"),"rustc_target",t);
      await Bun.write(file,rs);
      await Bun.write(join(src,"driver/src/filesearch.rs"),api);
      const idx=moduleIndex(src,out,hostCfg(arch),new Map(),sys,[],new Map(),new Map(),env),dest=idx.target(file);
      const ts=translate(rs,dest,idx.resolver(file,dest,()=>undefined,true));
      await idx.writePaths(new Map([[file,ts]]));
      return {ts,path:readFileSync(join(out,"target/src/lib.paths.ts"),"utf8")};
    }
    for(const arch of ["arm64","x64"]){
      const result=await build(rust,helper,target,arch);
      expect(similarity(rust,result.ts)).toBeGreaterThanOrEqual(.6);
      expect(result.path).toBe(read("output/rustc_target/src/lib.paths.ts"));
    }
    const custom=await build(rust.replaceAll("SearchPath","LibraryDir").replaceAll("Framework","Addon")
      .replace("framework=","套件="),helper,target,"arm64",new Map([["CFG_LIBDIR_RELATIVE","lib🍏"]]));
    expect(custom.ts).toContain('strip_prefix("套件=")');
    expect(custom.ts).toContain('PathKind.Addon');
    expect(custom.path).toContain('"CFG_LIBDIR_RELATIVE", "lib🍏"');
    await expect(build(rust,helper.replace("sysroot.join","other.join"))).rejects.toThrow();
    await expect(build(rust,helper,target.replace("PRIMARY_LIB_DIR.into()","SECONDARY_LIB_DIR.into()"))).rejects.toThrow();
    for(const bad of [rust.replace("Arc<Path>","Rc<Path>"),rust.replace("PathKind::Native","PathKind::Missing"),
      rust.replace("!is_unstable_enabled","is_unstable_enabled"),rust.replace("triple.tuple()","triple.missing()"),
      rust.replace("PathKind::All, _)","PathKind::Native, _)")])
      await expect(build(bad)).rejects.toThrow();
  }finally{rmSync(dir,{recursive:true,force:true});}
},30000);

const triple={tuple:()=>"arm🌍"};
const dcx={early_fatal(msg:string):never{throw Error(msg);}};
const text=(p:SearchPath)=>Buffer.from(p.dir.raw()).toString();
test("UTF-8 prefixes, wildcard matching, builtin gating and path order",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-roots-"));
  try{
    const path=BytePath.from(dir),arg=(s:string,unstable=false)=>SearchPath.from_cli_opt(path,triple,dcx,s,unstable);
    for(const [prefix,kind] of [
      ["native=",PathKind.Native],["crate=",PathKind.Crate],["framework=",PathKind.Framework],
      ["dependency=",PathKind.Dependency],["all=",PathKind.All],["",PathKind.All],
    ] as const){
      const raw="目录🚢/../a//b",parsed=await arg(prefix+raw);
      expect(parsed.kind).toBe(kind);
      expect(text(parsed)).toBe(raw);
      expect(PathKindImpl.matches(kind,PathKind.All)).toBeTrue();
      expect(PathKindImpl.matches(PathKind.All,kind)).toBeTrue();
      expect(PathKindImpl.matches(kind,kind)).toBeTrue();
      await expect(arg(prefix)).rejects.toThrow("empty search path");
    }
    expect(PathKindImpl.matches(PathKind.Dependency,PathKind.Crate)).toBeFalse();
    expect(text(await arg("unknown=x"))).toBe("unknown=x");
    await expect(arg("@RUSTC_BUILTIN")).rejects.toThrow("unstable-options");
    await expect(arg("native=\ud800")).rejects.toThrow("UTF-8");
    expect(text(await arg("all=@RUSTC_BUILTINabc",true))).toBe(dir+"/lib/rustlib/arm🌍/lib/builtin/abc");
    mkdirSync(join(dir,"lib64/rustlib"),{recursive:true});
    expect(text(await arg("@RUSTC_BUILTIN",true))).toBe(dir+"/lib64/rustlib/arm🌍/lib/builtin/");
    expect(text(await arg("@RUSTC_BUILTIN/abs",true))).toBe("/abs");
    expect(text(await SearchPath.from_sysroot_and_triple(path,"x86_64"))).toBe(dir+"/lib64/rustlib/x86_64/lib");
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test("Unix sysroots preserve non-UTF-8 bytes through directory lookup and join",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-raw-"));
  const bytes=(suffix:string)=>Buffer.concat([Buffer.from(dir+"/"),Buffer.of(255),Buffer.from(suffix)]);
  const made:Buffer[]=[];
  try{
    for(const s of ["","/lib64","/lib64/rustlib"]){const b=bytes(s);mkdirSync(b);made.push(b);}
    const result=await SearchPath.from_sysroot_and_triple(BytePath.from(bytes("")),"t");
    expect(Buffer.from(result.dir.raw())).toEqual(bytes("/lib64/rustlib/t/lib"));
  }finally{
    for(const b of made.reverse())rmdirSync(b);
    rmdirSync(dir);
  }
});

test("native and JIT exercise path classification, target callbacks and both path projections",()=>{
  const tmp=mkdtempSync(join(tmpdir(),"rc2ts-libpath-"));
  try{
    const entry="tests/libpath-records-aot.ts",built=buildProbe(tmp,entry);
    expect(built.causes,built.log.slice(-1200)).toBe(0);
    for(const cmd of [[process.execPath,"--tsconfig-override=output/tsconfig.json",entry],[built.probe]]){
      const run=Bun.spawnSync(cmd,{cwd:root});
      expect(run.exitCode,run.stderr.toString()).toBe(0);
      expect(run.stdout.toString()).toBe("true\n/🌍/../lib/rustlib/🍏/lib/builtin/目錄\n/🌍/../lib/rustlib/🍏/lib\n");
    }
  }finally{rmSync(tmp,{recursive:true,force:true});}
},60000);
